import { samplersOf } from '../../../engine/Gpu.js';
import { createBindGroupLayout } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';

/**
 * Bind group 1 of every cloud shader: the textures they all read. The binding order mirrors
 * `shaders/include/cloud_resources.wgsl` (each texture's sampler 32 above it).
 */
export class CloudResources {

	/**
	 * @param {GPUDevice} device
	 * @param {NoiseTextures} noise
	 * @param {GPUTexture} weatherMap
	 * @param {GPUTexture} skyView
	 * @return {Promise<CloudResources>}
	 */
	static async create( device, noise, weatherMap, skyView ) {

		return new CloudResources( device, await CloudShaders.load( 'include/cloud_resources.wgsl' ), noise, weatherMap, skyView );

	}

	constructor( device, code, noise, weatherMap, skyView ) {

		const samplers = samplersOf( device );

		/** @type {GPUBindGroupLayout} */
		this.layout = createBindGroupLayout( device, 1, [ code ] );

		/** @type {GPUBindGroup} */
		this.set = device.createBindGroup( {
			label: 'cloud resources',
			layout: this.layout,
			entries: [
				{ binding: 0, resource: noise.shape.createView() },
				{ binding: 1, resource: noise.detail.createView() },
				{ binding: 2, resource: noise.planar.createView() },
				{ binding: 3, resource: weatherMap.createView() },
				{ binding: 4, resource: skyView.createView() },
				{ binding: 32, resource: samplers.linearRepeat },
				{ binding: 33, resource: samplers.linearRepeat },
				{ binding: 34, resource: samplers.linearRepeat },
				{ binding: 35, resource: samplers.linearRepeat },
				{ binding: 36, resource: samplers.linearRepeatUClampV },
			],
		} );

	}

	dispose() {}

}
