/**
 * The lawn as a module (LawnRenderer.cs): starts the scene with the ground and everything growing
 * on it, in front of a picture of the sky. It does not put anything on screen; other modules add
 * to the scene and the application tone maps and shows it.
 *
 * Passes, in order:
 *  1. LawnMapPass - what grows where.
 *  2. ShadowPass - the lawn as seen from the sun, for shadows.
 *  3. ScenePass - ground, sky and every blade in view, into the scene.
 *
 * Which blades exist is decided between the first two: GrassField lists the tiles of lawn worth
 * drawing, and the vertex shaders grow the plants on them.
 *
 * The sky as the lawn needs it is four images that whoever draws the sky hands over each frame
 * (described in shaders/include/daylight.wgsl) - `sky` below is
 * `{ image, sunOnGround, skyOnGround, lightCentre: [x, z], lightSize, clearSky }`:
 * the sky as the camera sees it (radiance for every pixel of the screen); top-down maps of the
 * sunlight arriving on the ground, cloud shadows included, and of the light arriving from the
 * rest of the sky; the world position of the middle of the two maps (m) and the length of their
 * side (m); and the sky without its clouds, by direction (what far land fades into through the air).
 * The lawn knows nothing else about the sky.
 */

import { Camera } from '../engine/Camera.js';
import { createGeneratedImage, PushConstants, samplersOf, UniformBlock } from '../engine/Gpu.js';
import { createLookAt, createOrthographic, createPerspectiveFieldOfView, multiply } from '../engine/Numerics.js';
import { createBindGroupLayout, createShaderModule, loadShader } from '../engine/Shaders.js';
import { LawnCover } from './lawn/LawnLand.js';
import { LawnSettings } from './lawn/LawnSystem.js';
import { BladeLists } from './rendering/BladeLists.js';
import * as FarTilesModule from './rendering/FarTiles.js';
import { FarTiles } from './rendering/FarTiles.js';
import { FrameUniforms, MostLandLevels, MostPavedPatches, MostPavedStrips } from './rendering/FrameUniforms.js';
import * as GrassFieldModule from './rendering/GrassField.js';
import { FarListing, GrassField } from './rendering/GrassField.js';
import { Fades, farInstances, GrassLayer } from './rendering/GrassLayer.js';
import * as Swatches from './rendering/GroundSwatches.js';
import { GroundSwatches } from './rendering/GroundSwatches.js';
import { LandMetPass, LawnMapPass, OverPass, ReachPass, ScenePass, ShadowPass } from './rendering/Passes.js';
import * as SunShadow from './rendering/SunShadow.js';

const NoiseSize = 1024;

/** The size of the map of the shade of solid things (SolidShadows.cs), for the settings the shaders are told. */
const SolidShadeMapSize = 4096;

const shaderUrl = name => new URL( `./shaders/${ name }.wgsl`, import.meta.url );

/** The cosine of the turn of the sun (a fifth of a degree) at which the lawn's sun follows it. */
const SunStepCosine = Math.cos( 0.2 * Math.PI / 180 );

/**
 * Samples per pixel the far tiles' pictures and the ground's swatches are drawn with, whatever the
 * screen's scene has: they are made once and kept, and are the same picture either way.
 */
const PictureSamples = 4;

export class LawnRenderer {

	/**
	 * @param {GPUDevice} device
	 * @param {number} samples - Samples per pixel of the scene the lawn will be drawn into.
	 * @param {Object} sky - The sky's images (see above).
	 * @param {Object} [options]
	 * @param {?GPUTexture} [options.shadeMap] - The map of the shade of solid things: what keeps the sun off the lawn besides the lawn itself. None: nothing solid.
	 * @param {?Object} [options.land] - The land the lawn grows on (lawn/LawnLand.js), or null for level lawn.
	 * @param {boolean} [options.fullDetail=false]
	 * @param {number} [options.fullReach]
	 * @param {number} [options.farPictures] - How many pictures of the far ground are kept (FarTiles.DefaultPictures; at most FarTiles.MostPictures).
	 * @param {boolean} [options.listBlades=true] - False to draw every slot of every draw, as the original does, instead of listing the blades that are there first (BladeLists).
	 * @param {number} [options.bladeSlots] - How many slots there is room to list in a frame (BladeLists.DefaultSlots); draws past that are drawn as the original draws them.
	 * @param {boolean} [options.relightFarTiles=true] - False to keep in each far tile's picture the light of the moment it was drawn, as the original does, instead of putting the light there is on as it is shown (FarTiles.relit).
	 * @param {boolean} [options.farTiles=true] - False to shade the far ground as it was before the far tiles: from what covers it, without drawing it.
	 * @return {Promise<LawnRenderer>}
	 */
	static async create( device, samples, sky, options = {} ) {

		const { shadeMap = null, land = null, fullDetail = false, fullReach = GrassFieldModule.FullDetailReach, farTiles = true, farPictures = FarTilesModule.DefaultPictures, listBlades = true, bladeSlots, relightFarTiles = true } = options;

		if ( land !== null && land.levels > MostLandLevels ) throw new Error( `The lawn can be handed at most ${ MostLandLevels } squares of land.` );

		const lawn = new LawnRenderer();
		lawn.device = device;
		lawn._land = land;
		const samplers = samplersOf( device );

		// Without land, a texel of each to look at, that is never looked at.
		const texel = ( format, label ) => device.createTexture( { label, size: [ 1, 1 ], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT } );
		const landHeights = land?.heights ?? ( lawn._noLandHeights = texel( 'rg32float', 'no land heights' ) );
		const landCovers = land?.covers ?? ( lawn._noLandCovers = texel( 'rgba32uint', 'no land covers' ) );

		// The ground that has been worked: none here. Something to look at all the same, that is never looked at: one texel.
		const workedGround = lawn._noWorkedGround = texel( 'rgba8unorm', 'no worked ground' );
		device.queue.writeTexture( { texture: workedGround }, new Uint8Array( [ 0, 255, 0, 0 ] ), {}, [ 1, 1 ] );

		// The shade of solid things: none here unless handed a map. A map that says so: everything lit.
		let solidShade = shadeMap;

		if ( solidShade === null ) {

			solidShade = lawn._noShade = device.createTexture( { label: 'no solid shade', size: [ 1, 1 ], format: 'depth32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT } );
			const encoder = device.createCommandEncoder();
			encoder.beginRenderPass( { colorAttachments: [], depthStencilAttachment: { view: solidShade.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } } ).end();
			device.queue.submit( [ encoder.finish() ] );

		}

		// The shaders.
		const listing = listBlades;
		const names = [ 'backdrop.frag', 'over.frag', 'reach.frag', 'land_met.vert', 'land_met.frag', 'grass.vert', 'grass.frag', 'grass_shadow.vert', 'lawn_map.comp', 'noise.comp' ];
		if ( listing ) names.push( 'grass_grown.vert', 'grass_shadow_grown.vert' );
		const codes = {};
		await Promise.all( names.map( async name => codes[ name ] = await loadShader( shaderUrl( name ) ) ) );
		codes[ 'fullscreen.vert' ] = await loadShader( new URL( '../engine/shaders/fullscreen.vert.wgsl', import.meta.url ) );
		const modules = {};
		await Promise.all( Object.keys( codes ).filter( name => name !== 'noise.comp' ).map( async name => modules[ name ] = await createShaderModule( device, codes[ name ], name ) ) );

		// The layouts, read out of the shaders: what each group holds is the same in every shader that uses it.
		const drawing = [ codes[ 'backdrop.frag' ], codes[ 'grass.vert' ], codes[ 'grass.frag' ], codes[ 'grass_shadow.vert' ], codes[ 'fullscreen.vert' ] ];
		if ( listing ) drawing.push( codes[ 'grass_grown.vert' ], codes[ 'grass_shadow_grown.vert' ] );
		const frameLayout = lawn._frameLayout = createBindGroupLayout( device, 0, [ ...drawing, codes[ 'lawn_map.comp' ] ] );
		const lawnLayout = createBindGroupLayout( device, 1, drawing, {
			4: { texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } },   // the land's heights: read texel by texel
			9: { texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } },   // the far tiles' depths: 16 bits, read texel by texel
		} );
		const shadowLayout = createBindGroupLayout( device, 2, drawing );
		const skyLayout = lawn._skyLayout = createBindGroupLayout( device, 3, drawing, {
			4: { texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } },   // how far each block's rays are clear: read texel by texel
			5: { texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } },   // how far off each pixel's ray meets the land: the same
		} );

		lawn._push = new PushConstants( device );

		// Where the blades that are there are listed before they are drawn (not in the original).
		lawn._lists = listing ? await BladeLists.create( device, lawnLayout, lawn._push, bladeSlots ) : null;
		lawn._uniforms = lawn._newBlock( 'lawn frame' );

		lawn._noise = await createGeneratedImage( device, codes[ 'noise.comp' ], [ NoiseSize, NoiseSize ], 8, 'lawn noise' );
		lawn._lawnMapPass = new LawnMapPass( device, frameLayout, lawn._noise, { code: codes[ 'lawn_map.comp' ], module: modules[ 'lawn_map.comp' ] } );
		lawn._field = new GrassField( device, fullDetail, fullReach );
		lawn._swatches = await GroundSwatches.create( device, PictureSamples );
		lawn._far = await FarTiles.create( device, PictureSamples, farPictures, relightFarTiles );
		lawn._farAllowed = ! fullDetail;
		lawn._farOn = farTiles && lawn._farAllowed;

		// What the lawn's shaders read besides the frame's uniforms (Resources/LawnResources.cs): the same but for the tile list.
		const lawnGroup = field => {

			const entries = [
				{ binding: 0, resource: lawn._lawnMapPass.map.createView() }, { binding: 32, resource: samplers.linearRepeat },
				{ binding: 1, resource: lawn._noise.createView() }, { binding: 33, resource: samplers.linearRepeat },
				{ binding: 2, resource: { buffer: field.tileList } },
				{ binding: 3, resource: workedGround.createView() }, { binding: 35, resource: samplers.linearRepeat },
				{ binding: 4, resource: landHeights.createView() }, { binding: 36, resource: samplers.nearestClamp },
				{ binding: 5, resource: landCovers.createView() },
				{ binding: 6, resource: lawn._swatches.image.createView( { dimension: '2d-array' } ) }, { binding: 38, resource: samplers.mipmappedRepeat },
				{ binding: 7, resource: { buffer: lawn._far.list } },
				{ binding: 8, resource: lawn._far.atlas.createView() }, { binding: 40, resource: samplers.linearClamp },
				{ binding: 9, resource: lawn._far.depthAtlas.createView() }, { binding: 41, resource: samplers.nearestClamp },
				{ binding: 10, resource: lawn._far.atlasSky.createView() },
			];

			// (Only what the shaders declare is in the layout: a texture that is only loaded has no sampler.)
			const declared = new Set( lawn._declared( lawnLayout, drawing, 1 ) );
			return device.createBindGroup( { label: 'lawn', layout: lawnLayout, entries: entries.filter( entry => declared.has( entry.binding ) ) } );

		};

		lawn._lawn = lawnGroup( lawn._field );

		// The swatches are drawn with the lawn's own passes, from a tile list and per-frame data of their own.
		// (A swatch's square of ground is a few metres: its list needs no more room than this. It is let go of once the swatches are made.)
		lawn._bakeField = new GrassField( device, true, 30, false, 1 << 17 );
		lawn._bakeLawn = lawnGroup( lawn._bakeField );
		lawn._bakeUniforms = lawn._newBlock( 'swatch frame' );
		lawn._framesSinceMade = - 1;

		lawn._skyDeclared = new Set( lawn._declared( skyLayout, drawing, 3 ) );
		lawn._reachPass = new ReachPass( device, [ frameLayout, lawnLayout ], modules[ 'fullscreen.vert' ], modules[ 'reach.frag' ] );
		lawn._overPass = new OverPass( device, modules[ 'fullscreen.vert' ], { code: codes[ 'over.frag' ], module: modules[ 'over.frag' ] }, samples );
		lawn._shade = null;

		/**
		 * (Not in the original.) The water: `flow`, how fast a stream runs where it falls gently (m/s; 0: all water is
		 * still, and moves with the wind alone); `overcast`, how much of the sky is cloud (0 to 1); `foam`, how much of
		 * the white of broken water shows (0 to 1); `absorbs`, how quickly it takes each colour out of the light passing
		 * through it (1/m); `body`, the colour of the light it scatters back. As set here: clear, still water.
		 */
		lawn.water = { flow: 0, overcast: 0, foam: 0, absorbs: [ 0.48, 0.14, 0.10 ], body: [ 0.010, 0.028, 0.032 ] };
		lawn._landMetPass = new LandMetPass( device, [ frameLayout, lawnLayout ], modules[ 'land_met.vert' ], modules[ 'land_met.frag' ], land === null ? 256 : land.side );
		lawn.setSky( sky );

		// (Not in the original, which always draws with several samples a pixel.) With one sample a blade
		// thinner than a pixel cannot cover a share of it: it is drawn in that share of the pixels it
		// crosses instead, which ones changing with every frame, and the picture gathered over the frames
		// (TemporalPass) makes the share of it.
		if ( samples === 1 ) {

			const whole = '    return vec4f(colour, in.inRibbon.z);';
			if ( ! codes[ 'grass.frag' ].includes( whole ) ) throw new Error( 'LawnRenderer: grass.frag has changed; its one-sample form must be made anew.' );
			const oneSample = codes[ 'grass.frag' ]
				.replace( '    @location(0) inPosition: vec3f,', '    @builtin(position) fragCoord: vec4f,\n    @location(0) inPosition: vec3f,' )
				.replace( whole, `    let shift = frame.capture.yz / frame.timing.z * 61.0;
    let speck = fract(52.9829189 * fract(dot(floor(in.fragCoord.xy) + floor(shift), vec2f(0.06711056, 0.00583715))));
    if (in.inRibbon.z <= speck)
    {
        discard;
    }

    return vec4f(colour, 1.0);` );
			modules[ 'grass.frag, one sample' ] = await createShaderModule( device, oneSample, 'grass.frag, one sample' );

		}

		const sceneShaders = { fullscreen: modules[ 'fullscreen.vert' ], backdrop: modules[ 'backdrop.frag' ], grassVertex: modules[ 'grass.vert' ], grassFragment: modules[ 'grass.frag' ], grassFragmentOneSample: modules[ 'grass.frag, one sample' ] ?? null, grassGrownVertex: modules[ 'grass_grown.vert' ] ?? null };
		const shadowGrown = modules[ 'grass_shadow_grown.vert' ] ?? null;
		const sceneLayouts = [ frameLayout, lawnLayout, shadowLayout, skyLayout ];
		lawn._shadowPass = new ShadowPass( device, frameLayout, lawnLayout, shadowLayout, solidShade, modules[ 'grass_shadow.vert' ], SunShadow.MapSize, shadowGrown );
		lawn._scenePass = new ScenePass( device, sceneLayouts, sceneShaders, samples );

		// So are the far tiles' pictures, with a shadow map of their own that covers one tile at a time.
		lawn._farField = new GrassField( device, false, GrassFieldModule.FullDetailReach, true );
		lawn._farLawn = lawnGroup( lawn._farField );
		lawn._farUniforms = Array.from( { length: FarTilesModule.MostPerFrame }, ( _, n ) => lawn._newBlock( `far tile frame ${ n }` ) );

		// (Where the pictures are lit as they are shown, each is drawn a second time, under the sky's light alone: with a block of its own.)
		lawn._farSkyUniforms = lawn._far.relit ? Array.from( { length: FarTilesModule.MostPerFrame }, ( _, n ) => lawn._newBlock( `far tile frame ${ n }, sky` ) ) : [];
		lawn._farShadowPass = new ShadowPass( device, frameLayout, lawnLayout, shadowLayout, solidShade, modules[ 'grass_shadow.vert' ], FarTilesModule.ShadowMapSize, shadowGrown );
		lawn._farScenePass = PictureSamples === samples
			? lawn._scenePass
			: new ScenePass( device, sceneLayouts, sceneShaders, PictureSamples );
		// (Every pipeline is made in the background, side by side: wait for them all.)
		await Promise.all( [ lawn._shadowPass.ready, lawn._scenePass.ready, lawn._farShadowPass.ready, lawn._farScenePass.ready, lawn._lists?.ready, lawn._reachPass.ready, lawn._landMetPass.ready, lawn._overPass.ready ] );

		lawn._sunHeld = [ 0, 0, 0 ];

		/**
		 * Which columns of the screen the scene holds, where it is drawn at half the screen's width: 1 the
		 * even ones, 2 the odd, turn about; 0 where it is drawn at the screen's own width. Set before
		 * `record`, with `screen` (the screen's size), by whoever weaves the frames together (core/Renderer.js).
		 */
		lawn.weave = 0;
		lawn.screen = null;
		lawn._farJobs = [];
		lawn._farListing = new FarListing();

		lawn._farDrawn = 0;
		lawn._farFrames = 0;
		lawn._farFilling = 0;
		lawn._farCpu = 0;

		return lawn;

	}

	/** The binding numbers a group's layout was made with: those the shaders declare. */
	_declared( layout, codes, group ) {

		const numbers = [];

		for ( const code of codes ) {

			for ( const match of code.replace( /\/\/[^\n]*/g, '' ).matchAll( /@group\(\s*(\d+)\s*\)\s*@binding\(\s*(\d+)\s*\)/g ) ) {

				if ( Number( match[ 1 ] ) === group ) numbers.push( Number( match[ 2 ] ) );

			}

		}

		return numbers;

	}

	/**
	 * A block of the frame's uniforms with the buffer it is kept in and the groups it is bound by
	 * (with the push constants beside it): `group` for drawing - with the list of blades, where
	 * there is one - and `growGroup` for the compute passes that make that list.
	 */
	_newBlock( label ) {

		const frame = { label, block: new UniformBlock( this.device, FrameUniforms.Bytes, label ), uniforms: new FrameUniforms(), group: null, growGroup: null };
		const entries = [ { binding: 0, resource: { buffer: frame.block.buffer } }, this._push.entry ];
		const lists = this._lists;

		if ( lists !== null ) {

			frame.growGroup = this.device.createBindGroup( { label: frame.label, layout: lists.frameLayout, entries } );
			frame.group = this.device.createBindGroup( { label: frame.label, layout: this._frameLayout, entries: [ ...entries, { binding: 1, resource: { buffer: lists.slots } } ] } );

		} else {

			frame.group = this.device.createBindGroup( { label: frame.label, layout: this._frameLayout, entries } );

		}

		return frame;

	}

	/**
	 * Lays a picture someone else draws of part of the scene over it each frame, by its depth: both
	 * the size of the scene, as the frame's camera sees it. Null for none. (Not in the original.)
	 */
	setOver( colour, depth ) {

		this._overPass.setSource( colour, depth );

	}

	/**
	 * Tells the lawn of the shade of something solid, where the original has nothing solid on the land.
	 *
	 * @param {?Object} shade - `map`: its depth as the sun sees it (a depth image); `toMap`: the world to that
	 * map's clip space, sixteen numbers; `size`: the map's side in texels; `texel`: the metres one covers;
	 * `reach`: how far from `middle` (x, z) its shade is looked for (m). Null for none.
	 */
	setSolidShade( shade ) {

		this._shade = shade;
		const map = shade === null ? this._noShade : shade.map;
		if ( map === null || map === undefined ) return;
		this._shadowPass.setSolidShade( map );
		if ( this._farShadowPass !== this._shadowPass ) this._farShadowPass.setSolidShade( map );

	}

	/** Points the lawn at the sky's images again after they were recreated (a resize). */
	setSky( sky ) {

		this._skyOver = sky;
		const samplers = samplersOf( this.device );
		const entries = [
			{ binding: 0, resource: sky.image.createView() }, { binding: 32, resource: samplers.linearClamp },
			{ binding: 1, resource: sky.sunOnGround.createView() }, { binding: 33, resource: samplers.linearClamp },
			{ binding: 2, resource: sky.skyOnGround.createView() }, { binding: 34, resource: samplers.linearClamp },
			{ binding: 3, resource: sky.clearSky.createView() }, { binding: 35, resource: samplers.linearRepeatUClampV },
			{ binding: 4, resource: this._reachPass.view },
			{ binding: 5, resource: this._landMetPass.view },
		];
		this._sky = this.device.createBindGroup( { label: 'sky over lawn', layout: this._skyLayout, entries: entries.filter( entry => this._skyDeclared.has( entry.binding ) ) } );

	}

	/** Starts a frame: call before `bake` and `record`. */
	beginFrame() {

		this._push.reset();

		this._lists?.beginFrame();

	}

	/**
	 * Records the lawn's passes for one frame, after the sky's. Clears the targets and leaves them
	 * open for others to add to.
	 *
	 * @param {GPUCommandEncoder} encoder
	 * @param {SceneTargets} targets - The scene to start.
	 * @param {Camera} camera
	 * @param {Sun} sun
	 * @param {LawnSettings} lawn
	 * @param {Wind} wind
	 * @param {number} time - Time in seconds; drives the trembling of the blades in the wind.
	 * @param {Object} sky - This frame's sky. Its images must be the ones last given to `create` or `setSky`.
	 * @param {boolean} [drawLawn=true] - False to show the sky's picture alone, with no ground in front of it.
	 * @param {boolean} [othersFollow=false] - True if something else is drawn into the scene after the lawn, and needs its depth.
	 */
	record( encoder, targets, camera, sun, lawn, wind, time, sky, drawLawn = true, othersFollow = false ) {

		// (No strips or patches of paving, no worked ground and nothing solid here: the land has no street, buildings or tools.)
		const paved = [], patches = [];

		// (Where the scene is drawn at half the screen's width, it is the screen that says how wide the view is, and how large a pixel.)
		const extent = this.weave > 0 && this.screen !== null ? this.screen : targets.extent;
		const aspect = extent.width / extent.height;
		const tanHalfFov = Math.tan( camera.fovY * 0.5 );
		const viewProjection = camera.viewProjection( aspect );
		// (Not in the original.) The sun the lawn is lit and shadowed by moves in steps of a fifth of a
		// degree, not with every frame: the shadows are drawn into a map laid out square to the sun, and
		// with each least turn of it every blade's shadow fell on other dots of the map - their edges
		// flickered all the while the day went by. A step moves a blade's shadow by a millimetre.
		const held = this._sunHeld;
		const now = sun.direction;
		if ( held[ 0 ] * now[ 0 ] + held[ 1 ] * now[ 1 ] + held[ 2 ] * now[ 2 ] < SunStepCosine ) {

			held[ 0 ] = now[ 0 ]; held[ 1 ] = now[ 1 ]; held[ 2 ] = now[ 2 ];

		}

		const toSun = held;
		const field = this._field;
		const flatCover = LawnCover.of( lawn );

		if ( drawLawn ) {

			field.update( camera.position, viewProjection, toSun, paved, patches, this._land, flatCover );

		} else {

			field.clear();

		}

		const shadow = SunShadow.fit( toSun, field.shadowBoundsMin, field.shadowBoundsMax );
		const frame = this._uniforms;
		const { block, group: frameGroup, uniforms } = frame;
		const swatchesReady = this._swatches.ready && ! field.fullDetail;

		uniforms.clear()
			.set( 'viewProjection', viewProjection )
			.set( 'sunViewProjection', shadow.matrix )
			.set3( 'cameraPosition', camera.position, 0 )
			.set3( 'cameraRight', camera.right, tanHalfFov * aspect )
			.set3( 'cameraUp', camera.up, tanHalfFov )
			.set3( 'cameraForward', camera.forward, 0 )
			.set( 'resolution', [ extent.width, extent.height, 1 / extent.width, 1 / extent.height ] )
			.set( 'timing', [ time, field.fullDetail ? 1 : 0, 2 * tanHalfFov / extent.height, swatchesReady ? 1 : 0 ] )
			.set3( 'sunDirection', toSun, 0 )
			.set( 'groundLight', [ sky.lightCentre[ 0 ], sky.lightCentre[ 1 ], 1 / sky.lightSize, drawLawn ? 1 : 0 ] )
			// (Not in the original, where the blades' shadows always fade out over the last two metres: with
			// the far tiles on, the blades go on to where the tiles take over, which have shadows of their own,
			// and blades without any between the two stood out as a lighter ring round the camera.)
			.set( 'shadow', field.fullDetail || this._farOn
				? [ 1 / SunShadow.MapSize, 1e9, 2e9, 0 ]
				: [ 1 / SunShadow.MapSize, GrassFieldModule.ShadowFadeStart, GrassFieldModule.ShadowEnd, 0 ] )
			.set( 'wind', [ wind.direction[ 0 ], wind.direction[ 1 ], wind.speed, wind.gustiness ] )
			.set( 'windDrift', [ wind.drift[ 0 ], wind.drift[ 1 ], 0, 0 ] )

			// The camera moved by a fraction of a pixel (for an upscaler): the backdrop's rays turned with it, as the projection is.
			.set( 'capture', [ 0, - camera.jitter[ 0 ] * tanHalfFov * aspect, camera.jitter[ 1 ] * tanHalfFov, this.weave ] )
			.set( 'lawn', [ lawn.vitality, lawn.cover, lawn.patchiness, lawn.mapTile ] )
			.set( 'growth', [ lawn.bladeLength, lawn.thatch, lawn.weeds, GrassLayer.Tufts.cellSize ] )
			.set( 'detail', field.fullDetail
				? [ 1e9, 2e9, 1e9, 2e9 ]
				: this._farOn
					? [ FarTilesModule.Start, FarTilesModule.Start + 0.5, GrassLayer.Thatch.fadeStart, GrassLayer.Thatch.fadeEnd ]
					: [ GrassFieldModule.ThinningStart, GrassFieldModule.DrawDistance, GrassLayer.Thatch.fadeStart, GrassLayer.Thatch.fadeEnd ] )
			.setFlatCover( flatCover );

		if ( this._land !== null ) {

			uniforms.set( 'land', [ 1, this._land.side, this._land.levels, this._land.highest ] );
			for ( let level = 0; level < this._land.levels; level ++ ) uniforms.set( 'landLevels', this._land.window( level ), level );

		}

		// The shade of solid things: nothing casts any.
		const shade = this._shade;
		if ( shade === null ) {

			uniforms.set( 'shadeToMap', [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
			uniforms.set( 'shade', [ 1 / SolidShadeMapSize, 2 * 60 / SolidShadeMapSize, 60, 0 ] );

		} else {

			// (Not nothing here: what setSolidShade was told of - the tree's.)
			uniforms.set( 'shadeToMap', shade.toMap );
			uniforms.set( 'shade', [ 1 / shade.size, shade.texel, shade.reach, 1 ] );
			uniforms.set( 'shadeMiddle', [ shade.middle[ 0 ], shade.middle[ 1 ], 0, 0 ] );

		}
		uniforms.set( 'patching', [ patches.length, 0, 0, 0 ] );

		const water = this.water;
		uniforms.set( 'water', [ water.flow, water.overcast, water.foam, 0 ] );
		uniforms.set3( 'waterAbsorbs', water.absorbs, 0 );
		uniforms.set3( 'waterBody', water.body, 0 );

		// (Not in the original: the far tiles' pictures hold what the ground gives back of the sun's light and of the sky's, and are lit as they are shown.)
		uniforms.set( 'bake', [ 0, 0, 0, this._far.relit ? 1 : 0 ] );

		block.write( uniforms.f32 );
		this._lawnMapPass.record( encoder, frameGroup, uniforms );

		// The far tiles' pictures that are due, then the lawn near, which shows them past it.
		const fades = field.fullDetail ? Fades.None : this._farOn ? Fades.GrassToTheEnd : Fades.AsMade;

		// (The lawn near is found its places among the listed blades first: what there is no room for is the far tiles'.)
		const shadowDraws = this._shadowPass.plan( this._push, field.shadowCasters, fades, shadow.texelSize, this._lists );
		const sceneDraws = this._scenePass.plan( this._push, field.view, fades, this._lists );

		if ( this._farOn && drawLawn ) {

			this._drawFarTiles( encoder, uniforms, camera, toSun, paved, patches, flatCover, time );
			// (Shown from a little nearer than where the blades end - not in the original, which shows them from just there: the blades
			// end tile by tile, a tile's width this side or that of it, and the ground between showed as a broken line.)
			uniforms.set( 'farTiles', [ FarTilesModule.Start - 0.6, FarTilesModule.Smallest, FarTilesModule.Sizes, this._far.anyShown ? FarTilesModule.Farthest : 0 ] );
			block.write( uniforms.f32 );

		}

		this._shadowPass.record( encoder, frame, this._lawn, shadowDraws, this._lists );
		const resized = this._reachPass.resize( extent );
		if ( this._landMetPass.resize( extent ) || resized ) this.setSky( this._skyOver );
		this._reachPass.record( encoder, frame, this._lawn );
		this._landMetPass.record( encoder, frame, this._lawn, this._land === null ? 0 : this._land.levels );
		this._scenePass.record( encoder, frame, this._lawn, this._shadowPass.sampleGroup, this._sky, targets, sceneDraws, othersFollow || this._overPass.has, this._lists );
		if ( this._overPass.has ) this._overPass.record( encoder, targets );
		this._push.upload();
		this._lists?.upload();

	}

	/**
	 * Draws the far tiles' pictures that are due this frame (FarTiles.plan), as many as the budget
	 * allows: each with the lawn's own passes - its shadows where it has any, then its ground and
	 * blades - from the eye, its view fitted round the tile, lit and shaded as the lawn near is
	 * where it looks as far; and puts it into the atlas.
	 */
	_drawFarTiles( encoder, live, camera, toSun, paved, patches, flatCover, time ) {

		const started = performance.now();
		const viewProjection = live.matrix( 'viewProjection' );

		// A wider view round the camera's, half as wide again each way, whose tiles are drawn when
		// there is time, before they are turned to.
		const aspect = live.get( 'cameraRight', 3 ) / live.get( 'cameraUp', 3 );
		const aroundProjection = createPerspectiveFieldOfView( Math.min( camera.fovY * 1.4, 2.8 ), aspect * 2, Camera.NearPlane, Camera.FarPlane );
		aroundProjection[ 5 ] = - aroundProjection[ 5 ];   // M22
		const position = camera.position, forward = camera.forward;
		const aroundView = multiply( createLookAt( position, [ position[ 0 ] + forward[ 0 ], position[ 1 ] + forward[ 1 ], position[ 2 ] + forward[ 2 ] ], camera.up ), aroundProjection );
		const far = this._far;
		far.plan( position, viewProjection, aroundView, live.get( 'timing', 2 ), toSun, this._land, this._farJobs );
		this._farField.beginFarTiles();

		const spent = { blades: 0 };
		let drawn = 0;
		const detailScale = FarTilesModule.detailScale( live.get( 'timing', 2 ) );

		// Working out which tiles of lawn a picture is drawn from is the processor's part, and the
		// slow one; then they are drawn in turn while the budget lasts.
		for ( const job of this._farJobs ) {

			if ( spent.blades >= far.budgetNow || drawn >= this._farUniforms.length ) break;

			// (Not in the original, where every picture takes the screen's pixels for its detail: next to where
			// the blades drawn every frame end, a picture is drawn in the detail those have there - which goes
			// by distance alone - and only further out in what its size on the screen calls for. Otherwise the
			// blades were thinner, or thicker, one side of that line than the other, and the lawn lighter or
			// darker: a ring round the camera, the stronger the further the window's height is from 1125 pixels.)
			const away = job.near / 0.9;
			const reached = Math.min( Math.max( ( away - FarTilesModule.Start ) / ( 2 * FarTilesModule.Start ), 0 ), 1 );
			job.detailScale = 1 + ( detailScale - 1 ) * reached * reached * ( 3 - 2 * reached );

			GrassField.collectFarTile(
				this._farListing, job.eye, job.viewProjection, job.detailScale, toSun, this._land, flatCover, job.regionMin, job.regionMax, job.span, paved, patches );
			if ( ! this._drawFarTile( encoder, live, job, this._farListing, drawn, job.detailScale, toSun, time, spent ) ) break;

			drawn ++;

		}

		far.endDrawing();
		this._farDrawn += drawn;
		this._farFrames ++;
		this._farFilling += far.anyMissing ? 1 : 0;
		this._farCpu += performance.now() - started;

	}

	/** Records one far tile's picture from its tiles of lawn (worked out already): its shadows, its ground and blades; and puts it into the atlas. False if the frame's list is full. */
	_drawFarTile( encoder, live, job, listing, drawn, detailScale, toSun, time, spent ) {

		const farFades = this.farEverything ? Fades.None : Fades.GrassToTheEnd;
		const lists = this._farField.placeFarTile( listing );
		if ( lists === null ) return false;

		spent.blades += farInstances( lists );
		const shadow = SunShadow.fit( toSun, lists.shadowBoundsMin, lists.shadowBoundsMax, FarTilesModule.ShadowMapSize );
		const frame = this._farUniforms[ drawn ];
		const { block, uniforms } = frame;
		const { PictureWidth, PictureHeight, ShadowMapSize } = FarTilesModule;

		uniforms.copy( live )
			.set( 'viewProjection', job.viewProjection )
			.set( 'sunViewProjection', shadow.matrix )
			.set3( 'cameraPosition', job.eye, 0 )
			.set3( 'cameraRight', job.right, job.frustum[ 0 ] )
			.set3( 'cameraUp', job.up, job.frustum[ 1 ] )
			.set3( 'cameraForward', job.forward, 0 )
			.set( 'resolution', [ PictureWidth, PictureHeight, 1 / PictureWidth, 1 / PictureHeight ] )
			.set( 'timing', [ time, 0, 2 * job.frustum[ 0 ] / PictureWidth, live.get( 'timing', 3 ) ] )

			// Shadows from the picture's own map all through, as the lawn near has them.
			.set( 'shadow', [ 1 / ShadowMapSize, 1e9, 2e9, 0 ] )
			.set( 'detail', this.farEverything ? [ 1e9, 2e9, 1e9, 2e9 ] : [ 1e9, 2e9, GrassLayer.Thatch.fadeStart, GrassLayer.Thatch.fadeEnd ] )
			.set( 'capture', [ 1, job.frustum[ 2 ], job.frustum[ 3 ], detailScale ] )
			.set( 'farTiles', [ job.far, 0, 0, 0 ] )

			// (Not in the original: under a white sun alone, where the pictures are lit as they are shown.)
			.set( 'bake', [ 0, 0, this._far.relit ? 1 : 0, 0 ] );
		block.write( uniforms.f32 );

		// A place in the atlas for it; with none to be had, it is not drawn.
		const slot = this._far.place( job, toSun );
		if ( slot < 0 ) return true;

		if ( lists.shadows ) {

			this._farShadowPass.record( encoder, frame, this._farLawn, this._farShadowPass.plan( this._push, lists.shadowCasters, farFades, shadow.texelSize, this._lists ), this._lists );

		}

		// (Its depth is kept: the picture is kept in three dimensions.)
		const draws = this._farScenePass.plan( this._push, lists.view, farFades, this._lists );
		this._farScenePass.record( encoder, frame, this._farLawn, this._farShadowPass.sampleGroup, this._sky, this._far.target, draws, true, this._lists );
		this._far.store( encoder, slot, job );

		if ( this._far.relit ) {

			// The same again under a white sky alone: the same blades, already listed, and the same shadows.
			const sky = this._farSkyUniforms[ drawn ];
			sky.uniforms.copy( uniforms ).set( 'bake', [ 0, 0, 2, 0 ] );
			sky.block.write( sky.uniforms.f32 );
			this._farScenePass.record( encoder, sky, this._farLawn, this._farShadowPass.sampleGroup, this._sky, this._far.target, draws, true, this._lists, true );
			this._far.store( encoder, slot, job, true );

		}

		return true;

	}

	/** True if the far ground is drawn into kept pictures (FarTiles), false if shaded from what covers it. (Never in full detail.) */
	get drawsFarTiles() {

		return this._farOn;

	}

	set drawsFarTiles( value ) {

		this._farOn = value && this._farAllowed;

	}

	/** The far tiles since the last report: how many pictures were drawn a frame, and the processor's time on them; then starts again. */
	farTilesReport() {

		const counts = this._far.counts;
		const report = this._farFrames === 0
			? 'far tiles: none'
			: `far tiles: ${ ( this._farDrawn / this._farFrames ).toFixed( 2 ) } pictures a frame, CPU ${ ( this._farCpu / this._farFrames ).toFixed( 2 ) } ms a frame; ${ this._farFilling } frames with tiles in view not drawn yet; tiles ${ counts.tiles }, in view ${ counts.inView }, pictures kept ${ counts.kept } of ${ this._far.capacity }`;
		this._farDrawn = this._farFrames = this._farFilling = 0;
		this._farCpu = 0;
		return report;

	}

	/** True while the picture is still coming together: swatches of ground to make, or far tiles in view with no picture of their own yet. */
	get settling() {

		return ! this._swatches.ready || ( this._farOn && this._far.anyMissing );

	}

	/** True once the swatches the far ground takes its look from are all made. */
	get swatchesReady() {

		return this._swatches.ready;

	}

	/**
	 * Makes the next of the ground swatches (GroundSwatches), until all are made: draws a square of
	 * one kind of ground from straight above in full detail, near the camera (where the sky's light
	 * maps reach), and makes it into its swatch. Call once a frame, after the sky's light is worked
	 * out and before the lawn is recorded; it does nothing once they are made.
	 */
	bake( encoder, camera, sun, sky ) {

		const swatches = this._swatches;

		if ( swatches.ready ) {

			// What was only needed to make them goes once no frame in flight can still be using it.
			if ( this._framesSinceMade >= 0 && ++ this._framesSinceMade > 3 ) {

				swatches.done();
				this._bakeField.dispose();
				this._bakeUniforms.block.dispose();
				this._bakeField = null;
				this._bakeLawn = null;
				this._framesSinceMade = - 1;

			}

			return;

		}

		// (Every slot of a swatch's square is drawn, as the original draws it - too many to list: by the
		// pipelines nothing waited for at the start, so the swatches wait until those are there.)
		if ( ! this._shadowPass.whole || ! this._farScenePass.whole ) return;

		const Height = 10;
		const half = 0.5 * Swatches.Drawn;
		const TileSize = GrassFieldModule.TileSize;
		const cornerX = Math.floor( camera.position[ 0 ] / TileSize ) * TileSize + 40, cornerZ = Math.floor( camera.position[ 2 ] / TileSize ) * TileSize + 40;
		const middle = [ cornerX + half, 0, cornerZ + half ];
		const eye = [ middle[ 0 ], Height, middle[ 2 ] ];
		const forward = [ 0, - 1, 0 ], up = [ 0, 0, - 1 ], right = [ 1, 0, 0 ];
		const view = createLookAt( eye, middle, up );
		const projection = createOrthographic( Swatches.Drawn, Swatches.Drawn, 0.1, 4 * Height );
		projection[ 5 ] = - projection[ 5 ];   // M22
		const viewProjection = multiply( view, projection );

		const cover = Swatches.Kinds[ swatches.next ].cover;
		const toSun = sun.direction;
		const field = this._bakeField;
		field.update( eye, viewProjection, toSun, [], [], null, cover );
		const shadow = SunShadow.fit( toSun, field.shadowBoundsMin, field.shadowBoundsMax );

		const target = swatches.target;
		const extent = target.extent;
		const frame = this._bakeUniforms;
		const { block, group: frameGroup, uniforms } = frame;
		uniforms.clear()
			.set( 'viewProjection', viewProjection )
			.set( 'sunViewProjection', shadow.matrix )
			.set3( 'cameraPosition', eye, 0 )
			.set3( 'cameraRight', right, 0 )
			.set3( 'cameraUp', up, 0 )
			.set3( 'cameraForward', forward, 0 )
			.set( 'resolution', [ extent.width, extent.height, 1 / extent.width, 1 / extent.height ] )
			.set( 'timing', [ 0, 1, Swatches.Drawn / extent.height / Height, 0 ] )
			.set3( 'sunDirection', toSun, 0 )
			.set( 'groundLight', [ sky.lightCentre[ 0 ], sky.lightCentre[ 1 ], 1 / sky.lightSize, 1 ] )
			.set( 'shadow', [ 1 / SunShadow.MapSize, 1e9, 2e9, 0 ] )
			.set( 'lawn', [ 0, 0, 0, new LawnSettings().mapTile ] )
			.set( 'growth', [ 0, 0, 0, GrassLayer.Tufts.cellSize ] )
			.set( 'detail', [ 1e9, 2e9, 1e9, 2e9 ] )
			.setFlatCover( cover )
			.set( 'bake', [ 1, half, 0, 0 ] )
			.set( 'shadeToMap', [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
		block.write( uniforms.f32 );

		this._lawnMapPass.record( encoder, frameGroup, uniforms );
		this._shadowPass.record( encoder, frame, this._bakeLawn, this._shadowPass.plan( this._push, field.shadowCasters, Fades.None, shadow.texelSize ) );
		this._farScenePass.record( encoder, frame, this._bakeLawn, this._shadowPass.sampleGroup, this._sky, target, this._farScenePass.plan( this._push, field.view, Fades.None ), false );
		swatches.resolve( encoder );
		if ( swatches.ready ) this._framesSinceMade = 0;

	}

	dispose() {

		this._farShadowPass.dispose();
		for ( const { block } of [ ...this._farUniforms, ...this._farSkyUniforms ] ) block.dispose();
		this._farField.dispose();
		this._far.dispose();
		if ( this._bakeField !== null ) {

			this._bakeUniforms.block.dispose();
			this._bakeField.dispose();

		}

		this._swatches.dispose();
		this._shadowPass.dispose();
		this._reachPass.dispose();
		this._landMetPass.dispose();
		this._field.dispose();
		this._lawnMapPass.dispose();
		this._noise.destroy();
		this._noWorkedGround?.destroy();
		this._noLandHeights?.destroy();
		this._noLandCovers?.destroy();
		this._noShade?.destroy();
		this._uniforms.block.dispose();
		this._lists?.dispose();

	}

}

export { MostPavedPatches, MostPavedStrips };
