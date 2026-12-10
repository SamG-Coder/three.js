import { createComputePipeline, samplersOf } from '../../../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';

const Size = 1024;
const GroupSize = 8; // must match @workgroup_size in weather.comp

/**
 * Compute pass that redraws the weather map every frame: a top-down texture saying where clouds
 * are and what kind (see `shaders/weather.comp.wgsl` for the channels). The cloud shader reads it
 * instead of evaluating the weather at every ray-march step.
 */
export class WeatherMapPass {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout - Layout of bind group 0 (per-frame uniforms).
	 * @param {NoiseTextures} noise
	 * @return {Promise<WeatherMapPass>}
	 */
	static async create( device, frameLayout, noise ) {

		const code = await CloudShaders.load( 'weather.comp.wgsl' );
		const module = await createShaderModule( device, code, 'weather.comp' );
		return new WeatherMapPass( device, frameLayout, noise, code, module );

	}

	constructor( device, frameLayout, noise, code, module ) {

		/** The weather map. Ready for sampling once `record` has been recorded for the frame. @type {GPUTexture} */
		this.map = device.createTexture( {
			label: 'weather map',
			size: [ Size, Size ],
			format: 'rgba16float',
			usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
		} );

		this._setLayout = createBindGroupLayout( device, 1, [ code ] );
		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, this._setLayout ] } );
		this._pipeline = createComputePipeline( device, this._layout, module, 'weather' );

		this._set = device.createBindGroup( {
			label: 'weather map',
			layout: this._setLayout,
			entries: [
				{ binding: 0, resource: noise.planar.createView() },
				{ binding: 32, resource: samplersOf( device ).linearRepeat },
				{ binding: 1, resource: this.map.createView() },
			],
		} );

	}

	/**
	 * @param {GPUCommandEncoder} encoder
	 * @param {GPUBindGroup} frameSet
	 */
	record( encoder, frameSet ) {

		const pass = encoder.beginComputePass( { label: 'weather map' } );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameSet );
		pass.setBindGroup( 1, this._set );
		pass.dispatchWorkgroups( Size / GroupSize, Size / GroupSize, 1 );
		pass.end();

	}

	dispose() {

		this.map.destroy();

	}

}
