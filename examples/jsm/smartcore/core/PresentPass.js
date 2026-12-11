import { createGraphicsPipeline, PushConstants, samplersOf } from '../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule, loadShader } from '../engine/Shaders.js';

/**
 * Strength of the lens's veiling glare when the whole picture is sunlit lawn. There is less of
 * it the less of the picture is lawn and the lower the sun stands, and none over the sky alone.
 */
const VeilingGlare = 0.06;

/** What a sunlit lawn looks like on screen on average: the colour of the veil. */
const SunlitLawn = [ 0.50, 0.46, 0.31 ];

/**
 * How far the exposure follows the light on the lawn when the whole picture is lawn: 0 = not
 * at all, 1 = until shade looks as bright as sun. A picture of the sky alone is never adjusted.
 */
const ExposureFollowsLight = 0.6;

const clamp = ( value, min, max ) => Math.min( Math.max( value, min ), max );

/**
 * The camera's last step: averages the samples of the multisampled scene, meters the light,
 * applies exposure, white balance, the tone curve and lens glare, and writes the picture into
 * the image on screen
 * (see `shaders/present.frag.wgsl` and `shaders/include/tonemap.wgsl`).
 *
 * (The original's second pipeline, which shows an upscaler's picture instead of the scene, is not ported.)
 */
export class PresentPass {

	/**
	 * @param {GPUDevice} device
	 * @param {string} colorFormat - Format of the image on screen. The picture written is linear: give an sRGB format (say 'bgra8unorm-srgb', as a view of the canvas's texture) for it to be encoded.
	 * @param {?PushConstants} [constants] - The application's push constants (Gpu.js), if the pass is to share them: the application then uploads them. Left out, the pass keeps its own and sends them itself.
	 * @return {Promise<PresentPass>}
	 */
	static async create( device, colorFormat, constants = null, samples = 4 ) {

		const [ vertex, written ] = await Promise.all( [
			loadShader( new URL( '../engine/shaders/fullscreen.vert.wgsl', import.meta.url ) ).then( source => createShaderModule( device, source, 'fullscreen.vert' ) ),
			loadShader( new URL( './shaders/present.frag.wgsl', import.meta.url ) ),
		] );
		// (A scene of one sample a pixel is an image of another kind to the shader: read the same way, its one sample the first.)
		const code = samples > 1 ? written : written.replace( 'texture_multisampled_2d<f32>', 'texture_2d<f32>' ).replace( 'i32(textureNumSamples(scene))', '1' );
		const fragment = await createShaderModule( device, code, 'present.frag' );
		return new PresentPass( device, colorFormat, constants, code, vertex, fragment );

	}

	/** Use `PresentPass.create`. */
	constructor( device, colorFormat, constants, code, vertex, fragment ) {

		this._device = device;
		this._vertex = vertex;
		this._fragment = fragment;

		this._ownConstants = constants === null;
		this._constants = constants ?? new PushConstants( device, 64 );

		this._setLayout = createBindGroupLayout( device, 0, [ code ] );
		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ this._setLayout ] } );
		this._pipeline = this._createPipeline( colorFormat );

		this._scene = null;
		this._sceneView = null;

		/** Samples per pixel of the scene (the shader asks the image itself). */
		this.samples = 0;

		this._set = null;
		this._setSun = null;
		this._setSky = null;

	}

	/**
	 * Points the pass at the scene: at the start, and again after it was recreated.
	 *
	 * @param {GPUTexture} scene - The multisampled scene to show (rgba16float).
	 * @param {number} [samples] - Its samples per pixel.
	 */
	setSource( scene, samples = scene.sampleCount ) {

		this._scene = scene;
		this._sceneView = scene.createView();
		this.samples = samples;
		this._set = null;

	}

	/** Rebuilds the pipeline for an image on screen with a different format. */
	setColorFormat( colorFormat ) {

		this._pipeline = this._createPipeline( colorFormat );

	}

	/**
	 * Draws into the colour attachment that is currently being rendered to.
	 *
	 * @param {GPURenderPassEncoder} pass
	 * @param {Camera} camera
	 * @param {Sun} sun
	 * @param {GroundLight} light - This frame's light on the ground (CloudSky.groundLight), which the camera meters.
	 * @param {boolean} lawnInView - Whether there is a lawn in front of the sky.
	 * @param {number} [scale=1] - How many times larger each way the scene is than the picture: each pixel averages that many squared of its pixels.
	 */
	record( pass, camera, sun, light, lawnInView, scale = 1 ) {

		if ( this._scene === null ) throw new Error( 'PresentPass: setSource has not been called.' );

		if ( this._set === null || this._setSun !== light.sun || this._setSky !== light.sky ) {

			const samplers = samplersOf( this._device );
			this._setSun = light.sun;
			this._setSky = light.sky;
			this._set = this._device.createBindGroup( {
				label: 'present',
				layout: this._setLayout,
				entries: [
					// (The shader fetches single samples: the scene has no sampler.)
					{ binding: 0, resource: this._sceneView },
					{ binding: 1, resource: light.sun.createView() },
					{ binding: 33, resource: samplers.linearClamp },
					{ binding: 2, resource: light.sky.createView() },
					{ binding: 34, resource: samplers.linearClamp },
					this._constants.entry,
				],
			} );

		}

		// How much of the picture is lawn decides how much the lawn matters to the camera.
		const groundShare = lawnInView ? clamp( 0.5 - camera.pitch / camera.fovY, 0, 1 ) : 0;
		const sunHeight = clamp( sun.direction[ 1 ], 0, 1 );
		const standing = [
			( camera.position[ 0 ] - light.centre[ 0 ] ) / light.size + 0.5,
			( camera.position[ 2 ] - light.centre[ 1 ] ) / light.size + 0.5 ];

		// CameraConstants: the push constants of present.frag.
		const veil = VeilingGlare * groundShare * sunHeight;
		const constants = new Float32Array( [
			// veil: rgb = veiling glare in full sun, a = exposure in full sun.
			SunlitLawn[ 0 ] * veil, SunlitLawn[ 1 ] * veil, SunlitLawn[ 2 ] * veil, camera.exposure,
			// metering: xy = where the camera stands in the ground-light maps, z = sine of the sun's height, w = how far the exposure follows the light.
			standing[ 0 ], standing[ 1 ], sunHeight, ExposureFollowsLight * groundShare,
			// sampling: x = how many times larger each way the scene is than the picture on screen; y = (not in the original) how vivid the picture is made.
			scale, camera.vivid ?? 0, 0, 0,
		] );

		if ( this._ownConstants && this._constants.count >= this._constants.capacity ) this._constants.reset();
		const offset = this._constants.push( constants );
		if ( this._ownConstants ) this._constants.upload();

		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, this._set, [ offset ] );
		pass.draw( 3, 1, 0, 0 );

	}

	_createPipeline( colorFormat ) {

		return createGraphicsPipeline( this._device, { label: 'present', layout: this._layout, vertex: this._vertex, fragment: this._fragment, colorFormat } );

	}

	dispose() {

		if ( this._ownConstants ) this._constants.buffer.destroy();

	}

}
