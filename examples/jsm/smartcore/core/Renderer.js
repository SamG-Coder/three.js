/**
 * Draws one frame by putting the modules together (Rendering/Renderer.cs). Owns the scene the
 * modules draw into; the modules only record their passes.
 *
 *  1. CloudSky draws the picture of the sky and works out the light on the ground.
 *  2. LawnRenderer starts the scene: the land and the lawn in front of that picture, lit by that light.
 *  3. PresentPass turns the scene into the picture.
 *
 * The modules do not know each other: this class hands the sky's images to the lawn, and the land
 * round the camera to both the GPU and the lawn.
 *
 * (Of the original's renderer, what stands on level ground only is left out, as the original
 * leaves it out on a land made from a seed: the street, the buildings, the worked earth and the
 * tools; and the upscalers and the user interface.)
 */

import { SceneTargets, WantedFeatures } from '../engine/Gpu.js';
import { LawnRenderer } from '../grass/LawnRenderer.js';
import { CloudSky, RenderQuality } from '../sky/CloudSky.js';
import { LandImages } from '../world/LandImages.js';
import { LandForLawn } from './LandForLawn.js';
import { PresentPass } from './PresentPass.js';
import { TemporalPass } from './TemporalPass.js';

/**
 * The format of the picture: bytes, encoded for the screen (sRGB). What the present pass writes
 * is light as it is, and it writes through a view that encodes it (PictureViewFormat) - so whoever
 * shows the picture can put its bytes on the screen as they are.
 */
export const PictureFormat = 'rgba8unorm', PictureViewFormat = 'rgba8unorm-srgb';

export class Renderer {

	/**
	 * A device with what the port asks of it, where the adapter has it.
	 *
	 * @return {Promise<GPUDevice>}
	 */
	static async requestDevice() {

		const adapter = await navigator.gpu?.requestAdapter( { powerPreference: 'high-performance' } );
		if ( ! adapter ) throw new Error( 'WebGPU is not available here.' );

		const limits = {};
		for ( const name of [ 'maxTextureDimension2D', 'maxBufferSize', 'maxStorageBufferBindingSize', 'maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage', 'maxStorageBuffersPerShaderStage' ] ) {

			if ( adapter.limits[ name ] !== undefined ) limits[ name ] = adapter.limits[ name ];

		}

		limits.maxTextureDimension2D = Math.min( limits.maxTextureDimension2D, 16384 );

		return adapter.requestDevice( {
			requiredFeatures: WantedFeatures.filter( feature => adapter.features.has( feature ) ),
			requiredLimits: limits,
		} );

	}

	/**
	 * @param {GPUDevice} device
	 * @param {{width: number, height: number}} extent - The size of the picture.
	 * @param {Object} [options]
	 * @param {number} [options.samples=4] - Samples per pixel for anti-aliasing (WebGPU has 1 or 4; the original draws with 8).
	 * @param {?LandAroundClient} [options.land] - The land round the camera, on a map made from a seed; null on the flat one.
	 * @param {boolean} [options.farTiles=true]
	 * @param {boolean} [options.weave=true] - True to draw the scene at half the picture's width, every other column a frame, and weave the frames together where the picture is gathered over them (so only with `temporal`). Not in the original.
	 * @param {boolean} [options.temporal=true] - True to gather the picture over the frames, the camera moved a fraction of a pixel each (TemporalPass): far ground does not sparkle and edges are smooth. Not in the original.
	 * @param {number} [options.farPictures] - How many pictures of the far ground are kept.
	 * @param {number} [options.fullDetail=0]
	 * @return {Promise<Renderer>}
	 */
	static async create( device, extent, options = {} ) {

		const { samples = 4, land = null, farTiles = true, fullDetail = 0, listBlades = true, bladeSlots, relightFarTiles = true, temporal = true } = options;

		// (Not in the original.) Woven, the scene is drawn at half the picture's width - every other column of
		// it, the even ones in one frame and the odd in the next - and the frames are put together where the
		// picture is gathered over them (TemporalPass): so only where it is, and the picture an even width.
		const weave = options.weave !== false && temporal;
		if ( weave ) extent = { width: Math.max( extent.width & ~ 1, 2 ), height: extent.height };

		// (Not in the original.) How many far tiles' pictures are kept goes by the size of the picture: the
		// far tiles are cut so that each is about as large on the screen, so a larger screen has more of
		// them in view - and all the way round the camera more than were kept, so that turning on the spot
		// threw pictures away and drew them again, lap after lap, at a third of the frames' time. (The whole
		// round is some 2000 pictures at 1110 by 1248, and 2400 at 2560 by 1440: kept with a quarter to spare.)
		const pixels = extent.width * extent.height;
		const farPictures = options.farPictures ?? ( pixels <= 2.2e6 ? 2560 : pixels <= 4.2e6 ? 3072 : 4096 );
		const renderer = new Renderer();
		renderer.device = device;
		renderer.samples = samples;
		renderer._land = land;
		renderer._weave = weave;
		renderer._frames = 0;
		renderer._extent = { width: extent.width, height: extent.height };
		renderer._scene = new SceneTargets( device, renderer._sceneExtent(), samples );
		renderer._sky = await CloudSky.create( device, extent );
		performance.mark( 'smartcore:sky' );
		renderer._landImages = land === null ? null : new LandImages( device, land );
		const landHere = land === null ? null : new LandForLawn( land, renderer._landImages );

		// (The camera's last step and the gathering over frames are made meanwhile: they wait for nothing of the lawn's.)
		const presenting = PresentPass.create( device, PictureViewFormat, null, samples );
		const gathering = temporal ? TemporalPass.create( device, samples ) : null;

		// The lawn grows on the land.
		renderer._lawn = await LawnRenderer.create( device, samples, renderer._skyOverLawn(), {
			land: landHere, fullDetail: fullDetail > 0, fullReach: fullDetail > 0 ? fullDetail : 300, farTiles, farPictures, listBlades, bladeSlots, relightFarTiles,
		} );
		performance.mark( 'smartcore:lawn' );
		renderer._presentPass = await presenting;
		renderer._presentPass.setSource( renderer._scene.color, samples );
		renderer._temporal = await gathering;
		renderer._makePicture( extent );
		return renderer;

	}

	_makePicture( extent ) {

		this._picture?.destroy();

		/** The picture: what the camera makes of the scene, for whoever puts it on screen. */
		this._picture = this.device.createTexture( {
			label: 'picture', size: [ this._scene.extent.width, this._scene.extent.height ], format: PictureFormat, viewFormats: [ PictureViewFormat ],
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
		} );
		this._pictureView = this._picture.createView( { format: PictureViewFormat } );
		this._temporal?.setSource( this._picture, this._scene.depth, this._pictureView, [ this._extent.width, this._extent.height ] );

	}

	get picture() {

		return this._temporal?.picture ?? this._picture;

	}

	/** Forgets what the picture has gathered over the frames: after the camera is put somewhere else. */
	resetPicture() {

		this._temporal?.reset();

	}

	get extent() {

		return this._extent;

	}

	/**
	 * The camera as the next frame will have it - moved the fraction of a pixel that frame is moved by -
	 * for whoever draws something of their own to be laid over the scene (setOver): `view` and
	 * `projection` (sixteen numbers each, as the scene's shaders take them: clip space's y points down)
	 * and the scene's size in pixels. Call it before `drawFrame`, each frame.
	 */
	frameView( camera ) {

		const kept = camera.jitter;
		let jitter = this._temporal !== null ? this._temporal.jitter() : [ 0, 0 ];
		if ( this._weave ) jitter = [ jitter[ 0 ] - 2 * ( ( this._frames & 1 ) - 0.5 ) / this._extent.width, jitter[ 1 ] ];
		camera.jitter = jitter;
		const view = camera.view(), projection = camera.projection( this._extent.width / this._extent.height );
		camera.jitter = kept;
		return { view, projection, width: this._scene.extent.width, height: this._scene.extent.height };

	}

	/** Lays a picture someone else draws over the scene each frame, by its depth (LawnRenderer.setOver). */
	setOver( colour, depth ) {

		this._lawn.setOver( colour, depth );

	}

	/** Tells the lawn of the shade of something solid (LawnRenderer.setSolidShade). */
	setSolidShade( shade ) {

		this._lawn.setSolidShade( shade );

	}

	/** (Not in the original.) The water, to be changed as wanted: how fast streams run, how clear it is, what it scatters back (LawnRenderer.water). */
	get water() {

		return this._lawn.water;

	}

	/** The way to the sun as the lawn has it this frame (it follows the sun in small steps), and the maps of the light on the ground. */
	get lawnSun() {

		return this._lawn._sunHeld;

	}

	get groundLight() {

		return this._sky.groundLight;

	}

	/** The size the scene is drawn at: the picture's, or half as wide where the frames are woven. */
	_sceneExtent() {

		return this._weave ? { width: this._extent.width / 2, height: this._extent.height } : this._extent;

	}

	/** True if the far ground is drawn into kept pictures, tile by tile (SmartGrass FarTiles). */
	get farTiles() {

		return this._lawn.drawsFarTiles;

	}

	set farTiles( value ) {

		this._lawn.drawsFarTiles = value;

	}

	/** True while the picture is still coming together: in the first frames, and for a moment after the camera is put somewhere else. */
	get settling() {

		return this._lawn.settling;

	}

	farTilesReport() {

		return this._lawn.farTilesReport();

	}

	/** Makes the scene again at another size, and points everyone at it. */
	resize( extent ) {

		if ( this._weave ) extent = { width: Math.max( extent.width & ~ 1, 2 ), height: extent.height };
		this._extent = { width: extent.width, height: extent.height };
		this._sky.resize( extent );
		this._scene.resize( this._sceneExtent() );
		this._lawn.setSky( this._skyOverLawn() );
		this._presentPass.setSource( this._scene.color, this.samples );
		this._makePicture( extent );

	}

	/**
	 * Renders one frame into the picture.
	 *
	 * @param {Camera} camera
	 * @param {Sun} sun
	 * @param {WeatherSystem} weather
	 * @param {number} skyTime - Simulation time of the sky in seconds.
	 * @param {LawnSettings} lawn
	 * @param {Wind} wind
	 * @param {number} lawnTime - Time in seconds that drives the trembling of the grass.
	 * @param {boolean} drawLawn - False to show the sky alone.
	 */
	drawFrame( camera, sun, weather, skyTime, lawn, wind, lawnTime, drawLawn ) {

		const device = this.device;

		if ( this._land !== null ) {

			// The land follows the camera; what has come into it goes to the GPU before anything is drawn.
			this._land.update( { x: camera.position[ 0 ], y: camera.position[ 2 ] } );
			this._landImages.update( this._land );

		}

		// (The camera moved a fraction of a pixel, a different one each frame, for the picture to be gathered over the frames.)
		if ( this._temporal !== null ) camera.jitter = this._temporal.jitter();

		if ( this._weave ) {

			// The columns this frame holds, and the camera moved half a pixel of the picture to one side or
			// the other, so that the scene's pixels - two of the picture's wide - have those columns in their middles.
			const odd = this._frames ++ & 1;
			this._lawn.weave = this._temporal.weave = 1 + odd;
			this._lawn.screen = this._extent;
			camera.jitter = [ camera.jitter[ 0 ] - 2 * ( odd - 0.5 ) / this._extent.width, camera.jitter[ 1 ] ];

		}

		const encoder = device.createCommandEncoder( { label: 'frame' } );
		this._sky.record( encoder, camera, sun, weather, skyTime, RenderQuality.Fast );

		// In the first frames, one a frame: the swatches the far ground takes its look from.
		const sky = this._skyOverLawn();
		this._lawn.beginFrame();
		this._lawn.bake( encoder, camera, sun, sky );

		// The scene: the lawn starts it.
		this._lawn.record( encoder, this._scene, camera, sun, lawn, wind, lawnTime, sky, drawLawn, this._temporal !== null );
		camera.jitter = [ 0, 0 ];

		// Final image.
		const pass = encoder.beginRenderPass( { label: 'present', colorAttachments: [ { view: this._pictureView, loadOp: 'clear', storeOp: 'store' } ] } );
		this._presentPass.record( pass, camera, sun, this._sky.groundLight, drawLawn, 1 );
		pass.end();

		// ... and that laid over what the frames before have gathered.
		this._temporal?.record( encoder, camera );

		device.queue.submit( [ encoder.finish() ] );

	}

	/** What the lawn is told about the sky: its picture and the light it lets through. */
	_skyOverLawn() {

		const light = this._sky.groundLight;
		return { image: this._sky.image, sunOnGround: light.sun, skyOnGround: light.sky, lightCentre: light.centre, lightSize: light.size, clearSky: this._sky.clearSky };

	}

}
