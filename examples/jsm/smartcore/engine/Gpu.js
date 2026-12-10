/**
 * How the Smart Core port talks to the GPU: what SmartEngine's Graphics/Vulkan folder is to the
 * original, over WebGPU - the samplers, the kinds of pipeline, the scene's images, push constants.
 */

import { createShaderModule, PushConstantBinding } from './Shaders.js';

/** The formats of the images a 3D scene is drawn into (SceneTargets.cs). */
export const SceneColorFormat = 'rgba16float';
export const SceneDepthFormat = 'depth32float';

/** The device features the port asks for, where the adapter has them. */
export const WantedFeatures = [ 'float32-filterable', 'texture-formats-tier1', 'texture-formats-tier2', 'texture-compression-bc', 'timestamp-query' ];

/**
 * The few samplers the renderer needs, created once and shared (SamplerSet.cs).
 */
export class SamplerSet {

	constructor( device ) {

		const create = ( u, v, { compare = false, filter = 'linear', mipmapped = false, anisotropy = 1 } = {} ) => device.createSampler( {
			magFilter: filter,
			minFilter: filter,
			mipmapFilter: mipmapped ? 'linear' : 'nearest',
			lodMaxClamp: mipmapped ? 32 : 0,
			maxAnisotropy: anisotropy,
			addressModeU: u,
			addressModeV: v,
			addressModeW: u,
			compare: compare ? 'less-equal' : undefined,
		} );

		/** Bilinear, tiles in every direction (noise textures). */
		this.linearRepeat = create( 'repeat', 'repeat' );

		/** Bilinear, stops at the edges (screen-sized images). */
		this.linearClamp = create( 'clamp-to-edge', 'clamp-to-edge' );

		/** Bilinear, tiles horizontally only (panoramic lookup tables such as the sky view). */
		this.linearRepeatUClampV = create( 'repeat', 'clamp-to-edge' );

		/** Nearest texel, stops at the edges: for images read texel by texel. */
		this.nearestClamp = create( 'clamp-to-edge', 'clamp-to-edge', { filter: 'nearest' } );

		/** Trilinear through mip levels, tiles every way, and filtered along a slant: textures laid on the ground and seen far off. */
		this.mipmappedRepeat = create( 'repeat', 'repeat', { mipmapped: true, anisotropy: 16 } );

		/**
		 * For shadow maps: each lookup compares a reference depth with the stored one and returns the
		 * lit fraction, filtered over the four nearest texels. (Vulkan's clamps to a white border -
		 * everything outside the map counts as lit; WebGPU has no border, so the shaders see to that.)
		 */
		this.shadowCompare = create( 'clamp-to-edge', 'clamp-to-edge', { compare: true } );

	}

}

const samplerSets = new WeakMap();

/** The device's samplers (one set to a device). */
export function samplersOf( device ) {

	if ( ! samplerSets.has( device ) ) samplerSets.set( device, new SamplerSet( device ) );
	return samplerSets.get( device );

}

/**
 * A pipeline whose vertex shader makes its own vertices from the vertex and instance index (no
 * vertex buffers), drawing both sides of every triangle (PipelineFactory.CreateGraphics).
 *
 * @param {GPUDevice} device
 * @param {Object} options
 * @param {GPUPipelineLayout} options.layout
 * @param {GPUShaderModule} options.vertex
 * @param {?GPUShaderModule} [options.fragment] - None for a depth-only pipeline (shadow maps).
 * @param {string} [options.topology='triangle-list']
 * @param {?string} [options.colorFormat] - Format of the colour attachment, or none (depth only).
 * @param {?string} [options.depthFormat] - Format of the depth attachment, or none. With one, fragments are depth tested (nearer or equal wins) and written.
 * @param {number} [options.samples=1] - Samples per pixel of the attachments.
 * @param {boolean} [options.alphaToCoverage=false] - Turns the alpha a fragment outputs into the share of the pixel's samples it covers.
 * @param {boolean} [options.alphaBlend=false] - Lays what is drawn over what is there by its alpha.
 * @param {number} [options.depthBiasSlope=0] - Depth added per unit of a surface's slope.
 * @param {number} [options.depthBiasConstant=0] - Constant depth added to every fragment.
 * @return {GPURenderPipeline}
 */
export function createGraphicsPipeline( device, options ) {

	return device.createRenderPipeline( graphicsPipelineDescriptor( options ) );

}

/**
 * The same, made in the background: several asked for at once are compiled side by side, where
 * making them one after another holds everything up for each in turn.
 *
 * @return {Promise<GPURenderPipeline>}
 */
export function createGraphicsPipelineAsync( device, options ) {

	return device.createRenderPipelineAsync( graphicsPipelineDescriptor( options ) );

}

function graphicsPipelineDescriptor( options ) {

	const {
		label, layout, vertex, fragment = null, topology = 'triangle-list', colorFormat = null, depthFormat = null,
		samples = 1, alphaToCoverage = false, alphaBlend = false, depthBiasSlope = 0, depthBiasConstant = 0, moreColorFormats = [],
	} = options;

	const descriptor = {
		label,
		layout,
		vertex: { module: vertex, entryPoint: 'main' },
		primitive: {
			topology,
			cullMode: 'none',
			// (Counter-clockwise in Vulkan; the shaders turn clip space's y over for WebGPU, which turns the winding over with it.)
			frontFace: 'cw',
		},
		multisample: { count: samples, alphaToCoverageEnabled: alphaToCoverage },
	};

	if ( fragment !== null ) {

		descriptor.fragment = {
			module: fragment,
			entryPoint: 'main',
			targets: colorFormat === null ? [] : [ {
				format: colorFormat,
				blend: alphaBlend ? {
					color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
					alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
				} : undefined,
			}, ...moreColorFormats.map( format => ( { format } ) ) ],
		};

	}

	if ( depthFormat !== null ) {

		descriptor.depthStencil = {
			format: depthFormat,
			depthWriteEnabled: true,
			depthCompare: 'less-equal',
			depthBias: depthBiasConstant,
			depthBiasSlopeScale: depthBiasSlope,
		};

	}

	return descriptor;

}

export function createComputePipeline( device, layout, module, label ) {

	return device.createComputePipeline( { label, layout, compute: { module, entryPoint: 'main' } } );

}

/**
 * Stands in for Vulkan's push constants: a few bytes set per draw. Each block pushed in a frame is
 * written to a place of its own in one uniform buffer, bound at group 0, binding 15 with a dynamic
 * offset - the offset `push` returns. `upload` sends what was pushed, once, before the frame's
 * commands are submitted.
 */
export class PushConstants {

	/** The room each block has (bytes): the least a dynamic offset may step by. */
	static Slot = 256;

	/**
	 * @param {GPUDevice} device
	 * @param {number} [capacity=16384] - The most blocks pushed in a frame.
	 */
	constructor( device, capacity = 16384 ) {

		this.device = device;
		this.capacity = capacity;
		this.bytes = new ArrayBuffer( capacity * PushConstants.Slot );
		this.u8 = new Uint8Array( this.bytes );
		this.buffer = device.createBuffer( { label: 'push constants', size: this.bytes.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST } );
		this.count = 0;

	}

	/** What to put at binding 15 of a bind group. */
	get entry() {

		return { binding: PushConstantBinding, resource: { buffer: this.buffer, offset: 0, size: PushConstants.Slot } };

	}

	/** Starts a frame: nothing pushed yet. */
	reset() {

		this.count = 0;

	}

	/**
	 * Keeps a block of constants for one draw.
	 *
	 * @param {ArrayBufferView} data - At most 256 bytes.
	 * @return {number} The dynamic offset to bind with.
	 */
	push( data ) {

		if ( this.count >= this.capacity ) throw new Error( 'Too many push constants in one frame.' );
		const offset = this.count ++ * PushConstants.Slot;
		this.u8.set( new Uint8Array( data.buffer, data.byteOffset, data.byteLength ), offset );
		return offset;

	}

	/** Sends this frame's blocks to the GPU. Call before submitting the commands that use them. */
	upload() {

		if ( this.count > 0 ) this.device.queue.writeBuffer( this.buffer, 0, this.bytes, 0, this.count * PushConstants.Slot );

	}

}

/**
 * The images a 3D scene is drawn into before it reaches the screen: a multisampled colour image in
 * floating point and the depth buffer that goes with it (SceneTargets.cs).
 */
export class SceneTargets {

	/**
	 * @param {GPUDevice} device
	 * @param {{width: number, height: number}} extent
	 * @param {number} samples - Samples per pixel: 1 or 4.
	 */
	constructor( device, extent, samples ) {

		this.device = device;
		this.samples = samples;
		this.resize( extent );

	}

	/** Recreates the images at a new size. */
	resize( extent ) {

		this.color?.destroy();
		this.depth?.destroy();
		this.extent = { width: extent.width, height: extent.height };
		const size = [ extent.width, extent.height ];
		const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
		this.color = this.device.createTexture( { label: 'scene colour', size, format: SceneColorFormat, sampleCount: this.samples, usage } );
		this.depth = this.device.createTexture( { label: 'scene depth', size, format: SceneDepthFormat, sampleCount: this.samples, usage } );
		this.colorView = this.color.createView();
		this.depthView = this.depth.createView();

	}

	dispose() {

		this.color.destroy();
		this.depth.destroy();

	}

}

/**
 * Begins rendering 3D geometry into a depth attachment and, optionally, a colour attachment
 * (SceneTarget.Begin). The first renderer to draw clears them (depth to "far", colour to black);
 * the ones after it keep what is there and are depth tested against it.
 *
 * @param {GPUCommandEncoder} encoder
 * @param {?GPUTextureView} colorView - The colour attachment, or null for a depth-only pass (shadow maps).
 * @param {GPUTextureView} depthView
 * @param {boolean} clear - True to start from empty images; false to draw on top of what an earlier pass left.
 * @param {boolean} keepDepth - True if the depth image is used afterwards.
 * @return {GPURenderPassEncoder}
 */
export function beginScene( encoder, colorView, depthView, clear, keepDepth, label ) {

	const load = clear ? 'clear' : 'load';

	return encoder.beginRenderPass( {
		label,
		colorAttachments: colorView === null ? [] : [ { view: colorView, loadOp: load, storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ],
		depthStencilAttachment: { view: depthView, depthLoadOp: load, depthStoreOp: keepDepth ? 'store' : 'discard', depthClearValue: 1 },
	} );

}

/**
 * An image filled once by a compute shader that writes to binding 0 of group 0 (GeneratedImage.cs):
 * noise and the like.
 *
 * @param {GPUDevice} device
 * @param {string} code - The compute shader's source.
 * @param {Array<number>} extent - Width, height and, for a 3D image, depth.
 * @param {number} groupSize - The shader's workgroup size along each side.
 * @return {Promise<GPUTexture>} An rgba8unorm image, ready to be sampled.
 */
export async function createGeneratedImage( device, code, extent, groupSize, label ) {

	const [ width, height, depth = 1 ] = extent;
	const dimension = depth > 1 ? '3d' : '2d';
	const texture = device.createTexture( {
		label, size: [ width, height, depth ], dimension, format: 'rgba8unorm',
		usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
	} );

	const module = await createShaderModule( device, code, label );
	const pipeline = device.createComputePipeline( { label, layout: 'auto', compute: { module, entryPoint: 'main' } } );
	const group = device.createBindGroup( { layout: pipeline.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: texture.createView() } ] } );

	const encoder = device.createCommandEncoder();
	const pass = encoder.beginComputePass();
	pass.setPipeline( pipeline );
	pass.setBindGroup( 0, group );
	pass.dispatchWorkgroups( width / groupSize, height / groupSize, Math.max( Math.floor( depth / groupSize ), 1 ) );
	pass.end();
	device.queue.submit( [ encoder.finish() ] );

	return texture;

}

const mipPipelines = new WeakMap();

/**
 * Fills an image's mip levels below the top, each from the one above it, for every layer
 * (GpuImage.GenerateMips): each texel the average of the four over it.
 *
 * @param {GPUDevice} device
 * @param {GPUCommandEncoder} encoder
 * @param {GPUTexture} texture - With RENDER_ATTACHMENT and TEXTURE_BINDING usage.
 */
export function generateMips( device, encoder, texture ) {

	let byFormat = mipPipelines.get( device );
	if ( byFormat === undefined ) mipPipelines.set( device, byFormat = new Map() );

	let pipeline = byFormat.get( texture.format );

	if ( pipeline === undefined ) {

		const module = device.createShaderModule( { label: 'mips', code: /* wgsl */`
			@group(0) @binding(0) var above: texture_2d<f32>;
			@group(0) @binding(1) var aboveSampler: sampler;
			struct Corner { @builtin(position) position: vec4f, @location(0) uv: vec2f }
			@vertex fn corner(@builtin(vertex_index) index: u32) -> Corner {
				let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
				return Corner(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
			}
			@fragment fn average(corner: Corner) -> @location(0) vec4f { return textureSampleLevel(above, aboveSampler, corner.uv, 0.0); }` } );
		pipeline = device.createRenderPipeline( {
			label: 'mips', layout: 'auto',
			vertex: { module, entryPoint: 'corner' },
			fragment: { module, entryPoint: 'average', targets: [ { format: texture.format } ] },
		} );
		byFormat.set( texture.format, pipeline );

	}

	const sampler = samplersOf( device ).linearClamp;

	for ( let layer = 0; layer < texture.depthOrArrayLayers; layer ++ ) {

		for ( let level = 1; level < texture.mipLevelCount; level ++ ) {

			const view = mip => texture.createView( { dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 } );
			const group = device.createBindGroup( { layout: pipeline.getBindGroupLayout( 0 ), entries: [ { binding: 0, resource: view( level - 1 ) }, { binding: 1, resource: sampler } ] } );
			const pass = encoder.beginRenderPass( { colorAttachments: [ { view: view( level ), loadOp: 'clear', storeOp: 'store' } ] } );
			pass.setPipeline( pipeline );
			pass.setBindGroup( 0, group );
			pass.draw( 3 );
			pass.end();

		}

	}

}

/**
 * A uniform block and the buffer it is kept in (UniformBlock.cs): written whole, once or more a frame.
 */
export class UniformBlock {

	/**
	 * @param {GPUDevice} device
	 * @param {number} size - Bytes.
	 */
	constructor( device, size, label ) {

		this.device = device;
		this.buffer = device.createBuffer( { label, size: Math.ceil( size / 16 ) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST } );

	}

	/** Writes the block. */
	write( data ) {

		this.device.queue.writeBuffer( this.buffer, 0, data.buffer, data.byteOffset, data.byteLength );

	}

	dispose() {

		this.buffer.destroy();

	}

}
