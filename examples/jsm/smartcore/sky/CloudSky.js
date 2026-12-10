import { UniformBlock } from '../engine/Gpu.js';
import { createBindGroupLayout } from '../engine/Shaders.js';
import { CloudShaders } from './rendering/CloudShaders.js';
import { beginColorTarget } from './rendering/ColorTarget.js';
import { FrameUniforms } from './rendering/FrameUniforms.js';
import { RenderQuality } from './rendering/RenderQuality.js';
import { SceneUniforms } from './rendering/SceneUniforms.js';
import { TemporalAccumulation } from './rendering/TemporalAccumulation.js';
import { CloudMarchPass } from './rendering/passes/CloudMarchPass.js';
import { CompositePass } from './rendering/passes/CompositePass.js';
import { GroundLightPass } from './rendering/passes/GroundLightPass.js';
import { SkyViewPass } from './rendering/passes/SkyViewPass.js';
import { WeatherMapPass } from './rendering/passes/WeatherMapPass.js';
import { CloudResources } from './rendering/resources/CloudResources.js';
import { CloudTargets } from './rendering/resources/CloudTargets.js';
import { NoiseTextures } from './rendering/resources/NoiseTextures.js';

export { RenderQuality };

/**
 * The light that reaches the ground through the sky: two top-down maps of a square of ground,
 * described in `shaders/ground_light.comp.wgsl`. Sample them at
 * (position.xz - centre) / size + 0.5.
 *
 * @typedef {Object} GroundLight
 * @property {GPUTexture} sun - Sunlight arriving on the ground, cloud shadows included.
 * @property {GPUTexture} sky - Light arriving on the ground from the rest of the sky.
 * @property {Array<number>} centre - World position (x, z) of the middle of the maps, in metres.
 * @property {number} size - Length of the maps' side in metres.
 */

/** Radiance, not screen colour: cloud next to the sun is far brighter than white. */
const ImageFormat = 'rgba16float';

/**
 * The sky as a module: draws the atmosphere and the clouds for a camera into `image`,
 * and works out the `groundLight` under them. It does not put anything on screen;
 * the application shows the picture behind whatever else it draws.
 *
 * Passes, in order:
 *  1. WeatherMapPass - where the clouds are.
 *  2. SkyViewPass - what the clear sky looks like.
 *  3. A cloud integrator draws the main cloud layer into a CloudTargets image: CloudMarchPass
 *     (fast). (The original's other one, path traced with hardware ray queries, is not ported.)
 *  4. CompositePass - sky + clouds + glare, into `image`.
 *  5. GroundLightPass - sunlight and skylight on the ground.
 */
export class CloudSky {

	/**
	 * @param {GPUDevice} device
	 * @param {{width: number, height: number}} extent - Size of the picture in pixels.
	 * @return {Promise<CloudSky>}
	 */
	static async create( device, extent ) {

		const sky = new CloudSky( device, extent );

		sky._frameLayout = createBindGroupLayout( device, 0, [ await CloudShaders.load( 'include/frame.wgsl' ) ] );
		sky._frameSet = device.createBindGroup( {
			label: 'sky frame',
			layout: sky._frameLayout,
			entries: [ { binding: 0, resource: { buffer: sky._uniforms.buffer } } ],
		} );
		const frameLayout = sky._frameLayout;

		[ sky._noise, sky._skyViewPass ] = await Promise.all( [ NoiseTextures.create( device ), SkyViewPass.create( device, frameLayout ) ] );
		sky._weatherPass = await WeatherMapPass.create( device, frameLayout, sky._noise );

		sky._cloudResources = await CloudResources.create( device, sky._noise, sky._weatherPass.map, sky._skyViewPass.lut );
		sky._cloudTargets = new CloudTargets( device, CloudSky.cloudExtent( sky._extent ) );
		[ sky._marchPass, sky._compositePass, sky._groundLightPass ] = await Promise.all( [
			CloudMarchPass.create( device, frameLayout, sky._cloudResources ),
			CompositePass.create( device, frameLayout, sky._cloudResources, sky._cloudTargets, ImageFormat ),
			GroundLightPass.create( device, frameLayout, sky._cloudResources ),
		] );

		return sky;

	}

	/** Use `CloudSky.create`. */
	constructor( device, extent ) {

		this._device = device;
		this._extent = { width: extent.width, height: extent.height };
		this._uniforms = new UniformBlock( device, FrameUniforms.Size, 'sky frame' );
		this._accumulation = new TemporalAccumulation();
		this._lastQuality = RenderQuality.Fast;
		this._groundLightCentre = [ 0, 0 ];

		/**
		 * The picture of the sky as the camera sees it: radiance per pixel, before exposure and tone
		 * mapping. Ready for sampling once `record` has been recorded for the frame.
		 *
		 * @type {GPUTexture}
		 */
		this.image = this._createImage( this._extent );
		this._imageView = this.image.createView();

	}

	/** Whether path tracing is available: never, over WebGPU (it has no ray queries). */
	get supportsPathTracing() {

		return false;

	}

	/** Size of the picture in pixels. */
	get extent() {

		return { width: this._extent.width, height: this._extent.height };

	}

	/**
	 * The sky without its clouds: radiance by direction, as a table (heading across, elevation down;
	 * shaders/include/sky_view.wgsl). What far land fades into, through the air - the clouds are
	 * behind it. Ready when `image` is.
	 *
	 * @type {GPUTexture}
	 */
	get clearSky() {

		return this._skyViewPass.lut;

	}

	/**
	 * The light reaching the ground. Ready when `image` is.
	 *
	 * @type {GroundLight}
	 */
	get groundLight() {

		return { sun: this._groundLightPass.sun, sky: this._groundLightPass.sky, centre: [ ...this._groundLightCentre ], size: GroundLightPass.AreaSize };

	}

	/**
	 * Changes the size of the picture. Nothing recorded with the old size may still be waiting to
	 * be submitted. `image` is a new texture afterwards, so whoever samples it has to be pointed
	 * at it again.
	 *
	 * @param {{width: number, height: number}} extent
	 */
	resize( extent ) {

		this._extent = { width: extent.width, height: extent.height };
		this.image.destroy();
		this.image = this._createImage( this._extent );
		this._imageView = this.image.createView();
		this._resizeCloudTargets();

	}

	/**
	 * Records the sky's passes for one frame. Call it before anything else is recorded in the
	 * frame, and once for each encoder that is submitted: the frame's uniforms are sent here.
	 *
	 * @param {GPUCommandEncoder} encoder
	 * @param {Camera} camera
	 * @param {Sun} sun
	 * @param {WeatherSystem} weather
	 * @param {number} simulationTime - Simulation time in seconds.
	 * @param {string} [quality] - Which cloud integrator to use: RenderQuality.Fast, the only one there is here (anything else falls back to it).
	 */
	record( encoder, camera, sun, weather, simulationTime, quality = RenderQuality.Fast ) {

		if ( ! this.supportsPathTracing ) {

			quality = RenderQuality.Fast;

		}

		if ( quality !== this._lastQuality ) {

			// The integrators draw at different resolutions, and one's image must not be blended into the other's.
			this._lastQuality = quality;
			this._resizeCloudTargets();

		}

		this._groundLightCentre = GroundLightPass.centreFor( camera.position );
		const scene = SceneUniforms.create(
			camera, sun, weather, simulationTime, this._extent.width, this._extent.height, this._groundLightCentre );
		const uniforms = FrameUniforms.create( scene, this._accumulation.next( scene, weather.lastCloudMotion ) );
		this._uniforms.write( uniforms );
		const frameSet = this._frameSet;

		this._cloudTargets.advance();

		// Inputs of the cloud passes.
		this._weatherPass.record( encoder, frameSet );
		this._skyViewPass.record( encoder, frameSet );

		// The main cloud layer, into this frame's cloud target.
		let pass = beginColorTarget( encoder, this._cloudTargets.currentView, false, 'cloud layer' );
		this._marchPass.record( pass, frameSet );
		pass.end();

		// The picture of the sky.
		pass = beginColorTarget( encoder, this._imageView, false, 'sky picture' );
		this._compositePass.record( pass, frameSet, this._cloudTargets.currentIndex );
		pass.end();

		this._groundLightPass.record( encoder, frameSet );

	}

	_createImage( extent ) {

		return this._device.createTexture( {
			label: 'sky picture',
			size: [ extent.width, extent.height ],
			format: ImageFormat,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
		} );

	}

	/**
	 * The size the clouds are marched at for a picture of a size. (Not in the original, which marches
	 * them for every pixel of the picture.) Past so many pixels they are marched for fewer, and spread
	 * over the picture where the sky's picture is put together: they are soft, and gathered over the
	 * frames besides, and at the size of a large screen marching them was a third of the frame.
	 */
	static cloudExtent( extent ) {

		const scale = Math.min( 1, Math.sqrt( CloudSky.MostCloudPixels / ( extent.width * extent.height ) ) );
		return { width: Math.max( 1, Math.round( extent.width * scale ) ), height: Math.max( 1, Math.round( extent.height * scale ) ) };

	}

	/**
	 * Recreates the cloud targets for the current picture size and quality. Whatever they had
	 * accumulated is gone.
	 */
	_resizeCloudTargets() {

		this._cloudTargets.resize( CloudSky.cloudExtent( this._extent ) );
		this._compositePass.setTargets( this._cloudTargets );
		this._accumulation.invalidate();

	}

	dispose() {

		this._groundLightPass.dispose();
		this._compositePass.dispose();
		this._marchPass.dispose();
		this._cloudTargets.dispose();
		this._cloudResources.dispose();
		this._skyViewPass.dispose();
		this._weatherPass.dispose();
		this._noise.dispose();
		this.image.destroy();
		this._uniforms.dispose();

	}

}

/** The most pixels the clouds are marched for: a picture of more has them spread over it. */
CloudSky.MostCloudPixels = 2e6;
