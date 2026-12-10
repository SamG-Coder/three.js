import { createGraphicsPipeline, samplersOf, UniformBlock } from '../engine/Gpu.js';
import { createLookAt, createTranslation, invert, multiply } from '../engine/Numerics.js';
import { createBindGroupLayout, createShaderModule, loadShader } from '../engine/Shaders.js';

/** The format of what is gathered: the picture's colours, as light (not encoded), in floating point - so that a little of a frame at a time adds up. */
export const GatheredFormat = 'rgba16float';

/** The picture for the screen: bytes, encoded (sRGB) as they are written through a view that encodes them. */
export const ShownFormat = 'rgba8unorm', ShownViewFormat = 'rgba8unorm-srgb';

/** How much of each frame goes into the result while the view is still: a twentieth, so about twenty frames are gathered. */
const Share = 0.05;

/** The fractions of a pixel the camera is moved by, frame after frame: sixteen spots spread evenly over a pixel (Halton's, to bases 2 and 3). */
const Spots = Array.from( { length: 16 }, ( _, n ) => [ halton( n + 1, 2 ) - 0.5, halton( n + 1, 3 ) - 0.5 ] );

function halton( index, base ) {

	let result = 0, fraction = 1 / base;

	while ( index > 0 ) {

		result += fraction * ( index % base );
		index = Math.floor( index / base );
		fraction /= base;

	}

	return result;

}

/**
 * Gathers the picture over the frames (not in the original, which leaves this to an upscaler: its
 * camera can be moved a fraction of a pixel each frame for one, and the lawn's shaders follow).
 *
 * Each frame the camera is moved by a different fraction of a pixel (`jitter`), and the frame's
 * picture is laid a little at a time over what has been gathered, each pixel's gathered colour
 * taken from where its spot in the scene was in the last frame's view (shaders/temporal.frag.wgsl).
 * Over a few frames each pixel has looked at all of the ground it covers, as a camera's does in
 * one exposure: far ground no longer sparkles, and an edge - a ridge against the sky - is smooth.
 */
export class TemporalPass {

	/**
	 * @param {GPUDevice} device
	 * @param {number} samples - Samples per pixel of the scene's depth.
	 * @return {Promise<TemporalPass>}
	 */
	static async create( device, samples ) {

		const pass = new TemporalPass();
		pass.device = device;
		const vertex = await createShaderModule( device, await loadShader( new URL( '../engine/shaders/fullscreen.vert.wgsl', import.meta.url ) ), 'fullscreen.vert' );
		const code = await loadShader( new URL( './shaders/temporal.frag.wgsl', import.meta.url ) );
		pass._vertex = vertex;
		pass._code = code;
		pass._block = new UniformBlock( device, 176, 'temporal' );
		pass._data = new Float32Array( 44 );
		pass._frame = 0;
		pass._last = null;
		pass._at = 0;
		pass._textures = [];
		pass._samples = samples;

		/**
		 * Which columns each frame's picture holds, where it is half as wide as what is gathered: 1 the even
		 * ones, 2 the odd; 0 where it is as wide. Set before `record`.
		 */
		pass.weave = 0;

		// (With one sample a pixel, the scene's depth is a plain image.)
		const source = samples > 1 ? code : code.replace( 'texture_depth_multisampled_2d', 'texture_depth_2d' );
		pass._layout = createBindGroupLayout( device, 0, [ source ] );
		pass._pipeline = createGraphicsPipeline( device, {
			label: 'temporal', layout: device.createPipelineLayout( { bindGroupLayouts: [ pass._layout ] } ),
			vertex, fragment: await createShaderModule( device, source, 'temporal.frag' ), colorFormat: GatheredFormat, moreColorFormats: [ ShownViewFormat ],
		} );
		return pass;

	}

	/**
	 * Points the pass at the picture and the scene's depth: at the start, and again after they were recreated.
	 *
	 * @param {GPUTexture} picture - Each frame's picture, as the camera made it.
	 * @param {GPUTexture} depth - The scene's depth.
	 */
	setSource( picture, depth, pictureView = picture.createView(), size = [ picture.width, picture.height ] ) {

		const layout = this._layout;
		for ( const texture of this._textures ) texture.destroy();

		// What has been gathered, twice over - one is read while the other is written - and the result, for whoever shows it.
		const make = label => this.device.createTexture( {
			label, size, format: GatheredFormat,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
		} );
		// (The picture for the screen is written with each frame's result, in the same pass: ready to be shown as it is.)
		this._textures = [ make( 'gathered 0' ), make( 'gathered 1' ), this.device.createTexture( {
			label: 'gathered picture', size, format: ShownFormat, viewFormats: [ ShownViewFormat ],
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
		} ) ];
		this._views = [ this._textures[ 0 ].createView(), this._textures[ 1 ].createView(), this._textures[ 2 ].createView( { format: ShownViewFormat } ) ];
		this._groups = [ 0, 1 ].map( from => this.device.createBindGroup( {
			label: 'temporal', layout,
			entries: [
				{ binding: 0, resource: { buffer: this._block.buffer } },
				{ binding: 1, resource: pictureView },
				{ binding: 2, resource: this._views[ from ] },
				{ binding: 34, resource: samplersOf( this.device ).linearClamp },
				{ binding: 3, resource: depth.createView() },
			],
		} ) );
		this._size = size;
		this._last = null;

	}

	/** The gathered picture, for the screen: bytes, encoded (ShownFormat). */
	get picture() {

		return this._textures[ 2 ];

	}

	/**
	 * The fraction of a pixel the camera is moved by this frame, as Camera.jitter takes it: in clip
	 * space (2 is the width or height of the picture).
	 */
	jitter() {

		const spot = Spots[ this._frame % Spots.length ];
		return [ - 2 * spot[ 0 ] / this._size[ 0 ], - 2 * spot[ 1 ] / this._size[ 1 ] ];

	}

	/** Forgets what has been gathered: the next frame starts afresh (the camera has been put somewhere else). */
	reset() {

		this._last = null;

	}

	/**
	 * Records laying this frame's picture over what has been gathered. After the picture is made.
	 *
	 * @param {GPUCommandEncoder} encoder
	 * @param {Camera} camera - With no jitter.
	 */
	record( encoder, camera ) {

		const [ width, height ] = this._size;

		// (Measured from where the camera is, not from the world's middle: far from it, the numbers would be too coarse.)
		const position = camera.position;
		const viewProjection = multiply( createLookAt( [ 0, 0, 0 ], camera.forward, camera.up ), camera.unjittered( width / height ) );
		const toWorld = invert( viewProjection );
		const last = this._last;
		const first = last === null || toWorld === null;
		const data = this._data;
		data.set( toWorld ?? viewProjection, 0 );
		data.set( first ? viewProjection : multiply( createTranslation( [ position[ 0 ] - last.position[ 0 ], position[ 1 ] - last.position[ 1 ], position[ 2 ] - last.position[ 2 ] ] ), last.viewProjection ), 16 );
		data.set( [ width, height, 1 / width, 1 / height, Share, first ? 1 : 0, this._samples, this.weave ], 32 );
		this._block.write( data );

		const from = this._at, to = 1 - from;
		const pass = encoder.beginRenderPass( { label: 'temporal', colorAttachments: [ { view: this._views[ to ], loadOp: 'clear', storeOp: 'store' }, { view: this._views[ 2 ], loadOp: 'clear', storeOp: 'store' } ] } );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, this._groups[ from ] );
		pass.draw( 3, 1, 0, 0 );
		pass.end();

		this._at = to;
		this._last = { viewProjection, position: [ ...position ] };
		this._frame ++;

	}

	dispose() {

		for ( const texture of this._textures ) texture.destroy();
		this._block.dispose();

	}

}
