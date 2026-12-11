/**
 * The lawn's passes (Rendering/Passes/LawnMapPass.cs, ShadowPass.cs, ScenePass.cs).
 */

import { beginScene, createComputePipeline, createGraphicsPipelineAsync, samplersOf, SceneColorFormat, SceneDepthFormat } from '../../engine/Gpu.js';
import { createBindGroupLayout } from '../../engine/Shaders.js';
import { drawAll, planAll } from './GrassLayer.js';
import * as SunShadow from './SunShadow.js';

/**
 * Draws the lawn map: what grows where - a tiling picture of vitality, cover, vigour and thatch,
 * redrawn each frame from the lawn's settings and a noise texture (shaders/lawn_map.comp.wgsl).
 */
export class LawnMapPass {

	static Size = 1024;
	static GroupSize = 8; // must match the workgroup size in lawn_map.comp.wgsl

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout
	 * @param {GPUTexture} noise
	 * @param {{code: string, module: GPUShaderModule}} shader - lawn_map.comp
	 */
	constructor( device, frameLayout, noise, shader ) {

		const size = LawnMapPass.Size;

		/** The lawn map. */
		this.map = device.createTexture( {
			label: 'lawn map', size: [ size, size ], format: 'rgba8unorm',
			usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
		} );

		// What the map was last drawn from (the frame's `lawn`): nothing yet.
		this._drawnFrom = new Float32Array( 4 ).fill( NaN );

		const layout = createBindGroupLayout( device, 1, [ shader.code ] );
		this._pipeline = createComputePipeline( device, device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, layout ] } ), shader.module, 'lawn map' );
		this._group = device.createBindGroup( {
			layout,
			entries: [
				{ binding: 0, resource: noise.createView() },
				{ binding: 32, resource: samplersOf( device ).linearRepeat },
				{ binding: 1, resource: this.map.createView() },
			],
		} );

	}

	/**
	 * @param {FrameUniforms} uniforms - The frame's, as they are bound: the map is drawn from their `lawn`
	 * alone, and is not drawn again while that is what it was last drawn from.
	 */
	record( encoder, frameGroup, uniforms ) {

		const drawn = this._drawnFrom;
		let same = true;
		for ( let n = 0; n < 4; n ++ ) {

			const value = uniforms.get( 'lawn', n );
			same &&= drawn[ n ] === value;
			drawn[ n ] = value;

		}

		if ( same ) return;

		const pass = encoder.beginComputePass( { label: 'lawn map' } );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameGroup, [ 0 ] );
		pass.setBindGroup( 1, this._group );
		pass.dispatchWorkgroups( LawnMapPass.Size / LawnMapPass.GroupSize, LawnMapPass.Size / LawnMapPass.GroupSize, 1 );
		pass.end();

	}

	dispose() {

		this.map.destroy();

	}

}

/**
 * Draws every blade that can cast a shadow into view, as seen from the sun, depth only. The map is
 * fitted to those blades each frame (SunShadow): the closer the camera is to the ground, the finer the shadows.
 */
export class ShadowPass {

	static DepthFormat = 'depth32float';
	static DepthBiasSlope = 1.5;

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout
	 * @param {GPUBindGroupLayout} lawnLayout
	 * @param {GPUBindGroupLayout} sampleLayout - The layout of the group the scene's shaders read the two shadow maps from (group 2).
	 * @param {GPUTexture} solidShadeMap - The map of the shade of solid things.
	 * @param {GPUShaderModule} vertex - grass_shadow.vert
	 * @param {number} [mapSize]
	 * @param {?GPUShaderModule} [grownVertex] - grass_shadow_grown.vert, where the blades that are there are listed before they are drawn (BladeLists).
	 */
	constructor( device, frameLayout, lawnLayout, sampleLayout, solidShadeMap, vertex, mapSize = SunShadow.MapSize, grownVertex = null ) {

		this.mapSize = mapSize;

		/** The shadow map. */
		this.map = device.createTexture( {
			label: 'lawn shadow map', size: [ mapSize, mapSize ], format: ShadowPass.DepthFormat,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
		} );
		this._view = this.map.createView();

		// Until shadows are first drawn into it, it is read as all lit (a far tile's picture may be
		// drawn with none, and still has it bound).
		const encoder = device.createCommandEncoder();
		beginScene( encoder, null, this._view, true, true ).end();
		device.queue.submit( [ encoder.finish() ] );

		const options = {
			label: 'lawn shadows',
			layout: device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, lawnLayout ] } ),
			topology: 'triangle-strip',
			depthFormat: ShadowPass.DepthFormat,
			depthBiasSlope: ShadowPass.DepthBiasSlope,
		};
		this._pipeline = null;
		this._grown = null;
		this._listing = grownVertex !== null;

		/** Resolves once the pass's pipelines are made (in the background, with everyone else's). */
		// (Where blades are listed, the pipeline that draws every slot is only for a draw there is no room
		// to list: it is made too, but nothing waits for it, and until it is there such a draw is left out.)
		const direct = createGraphicsPipelineAsync( device, { ...options, vertex } ).then( made => {

			this._pipeline = made;

		} );
		this.ready = grownVertex === null ? direct : createGraphicsPipelineAsync( device, { ...options, label: 'lawn shadows, listed', vertex: grownVertex } ).then( made => {

			this._grown = made;

		} );

		this._device = device;
		this._sampleLayout = sampleLayout;

		/** The group the scene's shaders read the shadow map, and the shade of solid things, from. */
		this.sampleGroup = null;
		this.setSolidShade( solidShadeMap );

	}

	/** Takes another map for the shade of solid things (a depth image, as the sun sees them). */
	setSolidShade( solidShadeMap ) {

		const compare = samplersOf( this._device ).shadowCompare;
		this.sampleGroup = this._device.createBindGroup( {
			layout: this._sampleLayout,
			entries: [
				{ binding: 0, resource: this._view },
				{ binding: 32, resource: compare },
				{ binding: 1, resource: solidShadeMap.createView( { aspect: 'depth-only' } ) },
				{ binding: 33, resource: compare },
			],
		} );

	}

	/** True once every pipeline of the pass is made, the one nothing waits for too. */
	get whole() {

		return this._pipeline !== null;

	}

	/**
	 * Lists the pass's draws (GrassLayer.planAll): to be handed to `record`. (Apart from it, so that
	 * the draws of the lawn near can be found their places before those of the far tiles' pictures.)
	 *
	 * @param {number} texelSize - Metres one texel of the map covers: blades are drawn at least as wide.
	 * @param {?BladeLists} [lists] - Where the blades that are there are listed before they are drawn; null to draw as the original does.
	 */
	plan( push, casters, fades, texelSize, lists = null ) {

		return planAll( push, casters, texelSize, fades, this._listing ? lists : null );

	}

	/**
	 * @param {Object} frame - The frame's uniforms as they are bound: `group` for drawing, `growGroup` for listing the blades.
	 * @param {Array<Object>} draws - As `plan` gave them.
	 */
	record( encoder, frame, lawnGroup, draws, lists = null ) {

		lists?.grow( encoder, frame.growGroup, lawnGroup, draws );

		const pass = beginScene( encoder, null, this._view, true, true, 'lawn shadows' );
		pass.setBindGroup( 1, lawnGroup );
		drawAll( pass, frame.group, draws, this._pipeline, this._grown, lists );
		pass.end();

	}

	dispose() {

		this.map.destroy();

	}

}

/**
 * Lays over the scene a picture someone else has drawn of part of it, with its depth
 * (shaders/over.frag.wgsl): tested against the scene's depth and written into it. (Not in the original.)
 */
export class OverPass {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUShaderModule} vertex - The screen-covering triangle.
	 * @param {{code: string, module: GPUShaderModule}} fragment
	 * @param {number} samples - Samples per pixel of the scene.
	 */
	constructor( device, vertex, fragment, samples ) {

		this._device = device;
		this._layout = createBindGroupLayout( device, 0, [ fragment.code ] );
		this._pipeline = null;
		this._group = null;

		/** Resolves once the pass's pipeline is made. */
		this.ready = createGraphicsPipelineAsync( device, {
			label: 'over', layout: device.createPipelineLayout( { bindGroupLayouts: [ this._layout ] } ), vertex, fragment: fragment.module,
			colorFormat: SceneColorFormat, depthFormat: SceneDepthFormat, samples,
		} ).then( made => {

			this._pipeline = made;

		} );

	}

	/** True if there is anything to lay over the scene. */
	get has() {

		return this._group !== null && this._pipeline !== null;

	}

	/**
	 * @param {?GPUTexture} colour - The picture (light, as the scene's is), the size of the scene; null for none.
	 * @param {?GPUTexture} depth - Its depth, as the scene's camera gives it.
	 */
	setSource( colour, depth ) {

		this._group = colour === null ? null : this._device.createBindGroup( {
			label: 'over', layout: this._layout,
			entries: [ { binding: 0, resource: colour.createView() }, { binding: 1, resource: depth.createView( { aspect: 'depth-only' } ) } ],
		} );

	}

	record( encoder, targets ) {

		const pass = beginScene( encoder, targets.colorView, targets.depthView, false, true, 'over' );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, this._group );
		pass.draw( 3, 1, 0, 0 );
		pass.end();

	}

}

/**
 * Draws the land as triangles to find, for every pixel, how far off its ray meets it
 * (shaders/land_met.vert.wgsl): an image the backdrop reads, so that each of its pixels starts
 * following its ray where the land is, and not from the eye. (Not in the original.)
 */
export class LandMetPass {

	/**
	 * @param {GPUDevice} device
	 * @param {Array<GPUBindGroupLayout>} layouts - Frame and lawn.
	 * @param {GPUShaderModule} vertex
	 * @param {GPUShaderModule} fragment
	 * @param {number} side - Samples along a side of each of the land's squares.
	 */
	constructor( device, layouts, vertex, fragment, side ) {

		this._device = device;
		this._pipeline = null;
		this._image = null;
		this._view = null;
		this._depth = null;
		this._depthView = null;
		this._width = 0;
		this._height = 0;

		// Two triangles between every four samples of a square; a corner's number says which sample it is.
		const across = side - 1;
		const indices = new Uint32Array( across * across * 6 );
		for ( let z = 0, at = 0; z < across; z ++ ) {

			for ( let x = 0; x < across; x ++ ) {

				const corner = z * side + x;
				indices[ at ++ ] = corner; indices[ at ++ ] = corner + 1; indices[ at ++ ] = corner + side;
				indices[ at ++ ] = corner + 1; indices[ at ++ ] = corner + side + 1; indices[ at ++ ] = corner + side;

			}

		}

		this._count = indices.length;
		this._indices = device.createBuffer( { label: 'land met, corners', size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST } );
		device.queue.writeBuffer( this._indices, 0, indices );

		/** Resolves once the pass's pipeline is made. */
		this.ready = createGraphicsPipelineAsync( device, {
			label: 'land met', layout: device.createPipelineLayout( { bindGroupLayouts: layouts } ), vertex, fragment,
			colorFormat: LandMetPass.Format, depthFormat: 'depth32float',
		} ).then( made => {

			this._pipeline = made;

		} );
		this.resize( { width: 1, height: 1 } );

	}

	/** The image: for each pixel of the screen, how far off (m) the land is in its red; 0 where there is none. */
	get view() {

		return this._view;

	}

	/**
	 * Makes the image the size of the screen.
	 *
	 * @return {boolean} True if it was made anew: whoever binds it must bind it again.
	 */
	resize( extent ) {

		if ( extent.width === this._width && extent.height === this._height ) return false;

		// (The images before are left to go by themselves: the frame being recorded may have used them already.)
		this._width = extent.width;
		this._height = extent.height;
		const size = [ extent.width, extent.height ];
		this._image = this._device.createTexture( { label: 'land met', size, format: LandMetPass.Format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING } );
		this._view = this._image.createView();
		this._depth = this._device.createTexture( { label: 'land met, depth', size, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT } );
		this._depthView = this._depth.createView();
		return true;

	}

	/**
	 * @param {number} levels - How many squares the land has.
	 */
	record( encoder, frame, lawnGroup, levels ) {

		const pass = encoder.beginRenderPass( {
			label: 'land met',
			colorAttachments: [ { view: this._view, loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ],
			depthStencilAttachment: { view: this._depthView, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
		} );
		pass.setBindGroup( 0, frame.group, [ 0 ] );
		pass.setBindGroup( 1, lawnGroup );
		pass.setPipeline( this._pipeline );
		pass.setIndexBuffer( this._indices, 'uint32' );

		// (A square to an instance: the shader is told which by the instance's number.)
		if ( levels > 0 ) pass.drawIndexed( this._count, levels );

		pass.end();

	}

	dispose() {

		this._indices.destroy();
		this._image.destroy();
		this._depth.destroy();

	}

}

LandMetPass.Format = 'r32float';

/**
 * Works out, for each block of the screen's pixels, how far their rays are clear of the land
 * (shaders/reach.frag.wgsl): a small image the backdrop reads, so that each of its pixels follows
 * its ray from there and not from the eye. (Not in the original.)
 */
export class ReachPass {

	/**
	 * @param {GPUDevice} device
	 * @param {Array<GPUBindGroupLayout>} layouts - Frame and lawn.
	 * @param {GPUShaderModule} vertex - The screen-covering triangle.
	 * @param {GPUShaderModule} fragment
	 */
	constructor( device, layouts, vertex, fragment ) {

		this._device = device;
		this._pipeline = null;
		this._image = null;
		this._view = null;
		this._width = 0;
		this._height = 0;

		/** Resolves once the pass's pipeline is made. */
		this.ready = createGraphicsPipelineAsync( device, {
			label: 'reach', layout: device.createPipelineLayout( { bindGroupLayouts: layouts } ), vertex, fragment, colorFormat: ReachPass.Format,
		} ).then( made => {

			this._pipeline = made;

		} );
		this.resize( { width: 1, height: 1 } );

	}

	/** The image: one pixel to a block of the screen's, how far (m) in its red. */
	get view() {

		return this._view;

	}

	/**
	 * Makes the image fit a screen of that size.
	 *
	 * @return {boolean} True if it was made anew: whoever binds it must bind it again.
	 */
	resize( extent ) {

		const width = Math.ceil( extent.width / ReachPass.Block ), height = Math.ceil( extent.height / ReachPass.Block );
		if ( width === this._width && height === this._height ) return false;

		// (The image before is left to go by itself: the frame being recorded may have used it already.)
		this._width = width;
		this._height = height;
		this._image = this._device.createTexture( {
			label: 'reach', size: [ width, height ], format: ReachPass.Format,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
		} );
		this._view = this._image.createView();
		return true;

	}

	record( encoder, frame, lawnGroup ) {

		const pass = encoder.beginRenderPass( { label: 'reach', colorAttachments: [ { view: this._view, loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] } );
		pass.setBindGroup( 0, frame.group, [ 0 ] );
		pass.setBindGroup( 1, lawnGroup );
		pass.setPipeline( this._pipeline );
		pass.draw( 3, 1, 0, 0 );
		pass.end();

	}

	dispose() {

		this._image.destroy();

	}

}

/** The pixels each way in a block (REACH_BLOCK in include/follow_ray.wgsl), and the image's format. */
ReachPass.Block = 8;
ReachPass.Format = 'r32float';

/**
 * Draws the backdrop (one triangle: each pixel follows its own ray to the ground, or shows the
 * sky's picture where there is none), then the blades in view, into a multisampled floating-point
 * image. Blades thinner than a pixel are faded by alpha to coverage.
 */
export class ScenePass {

	/**
	 * @param {GPUDevice} device
	 * @param {Array<GPUBindGroupLayout>} layouts - Frame, lawn, shadow maps, sky: one layout for both pipelines, so the groups stay bound from one to the next.
	 * @param {Object} shaders - The modules: fullscreen (vertex), backdrop (fragment), grassVertex, grassFragment.
	 * @param {number} samples
	 */
	constructor( device, layouts, shaders, samples ) {

		const layout = device.createPipelineLayout( { bindGroupLayouts: layouts } );
		const targets = { layout, colorFormat: SceneColorFormat, depthFormat: SceneDepthFormat, samples };

		this._backdrop = null;
		this._grass = null;
		this._grown = null;

		// Blades thinner than a pixel are faded through alpha to coverage instead of flickering.
		// (With one sample a pixel there is no coverage to turn alpha into: the blades' other fragment
		// shader leaves a thin blade out of some pixels instead, differently each frame - see LawnRenderer.)
		const grass = samples > 1
			? { ...targets, fragment: shaders.grassFragment, topology: 'triangle-strip', alphaToCoverage: true }
			: { ...targets, fragment: shaders.grassFragmentOneSample, topology: 'triangle-strip' };

		/** Resolves once the pass's pipelines are made (in the background, with everyone else's). */
		// (As the shadows' are: where blades are listed, nothing waits for the pipeline that draws every slot.)
		const direct = createGraphicsPipelineAsync( device, { label: 'grass', ...grass, vertex: shaders.grassVertex } ).then( made => {

			this._grass = made;

		} );
		this.ready = Promise.all( [
			createGraphicsPipelineAsync( device, { label: 'backdrop', ...targets, vertex: shaders.fullscreen, fragment: shaders.backdrop } ),
			! shaders.grassGrownVertex ? direct : createGraphicsPipelineAsync( device, { label: 'grass, listed', ...grass, vertex: shaders.grassGrownVertex } ),
		] ).then( ( [ backdrop, grown ] ) => {

			this._backdrop = backdrop;
			if ( shaders.grassGrownVertex ) this._grown = grown;

		} );
		this._listing = !! shaders.grassGrownVertex;

	}

	/** True once every pipeline of the pass is made, the one nothing waits for too. */
	get whole() {

		return this._grass !== null && this._backdrop !== null;

	}

	/** Lists the pass's draws of blades (GrassLayer.planAll): to be handed to `record`. */
	plan( push, runs, fades, lists = null ) {

		return planAll( push, runs, 0, fades, this._listing ? lists : null );

	}

	/**
	 * @param {Object} frame - The frame's uniforms as they are bound: `group` for drawing, `growGroup` for listing the blades.
	 * @param {SceneTargets} targets - The scene to start: cleared, and left for others to add to.
	 * @param {Array<Object>} draws - As `plan` gave them.
	 * @param {boolean} othersFollow - True if something else is drawn into the scene after the lawn, and needs its depth.
	 * @param {?BladeLists} [lists]
	 * @param {boolean} [listed=false] - True if these draws' blades have been listed already this frame: by an earlier pass of the same draws.
	 */
	record( encoder, frame, lawnGroup, shadowGroup, skyGroup, targets, draws, othersFollow, lists = null, listed = false ) {

		if ( ! listed ) lists?.grow( encoder, frame.growGroup, lawnGroup, draws );

		const pass = beginScene( encoder, targets.colorView, targets.depthView, true, othersFollow, 'lawn scene' );
		pass.setBindGroup( 0, frame.group, [ 0 ] );
		pass.setBindGroup( 1, lawnGroup );
		pass.setBindGroup( 2, shadowGroup );
		pass.setBindGroup( 3, skyGroup );
		pass.setPipeline( this._backdrop );
		pass.draw( 3, 1, 0, 0 );
		drawAll( pass, frame.group, draws, this._grass, this._grown, lists );
		pass.end();

	}

}
