import { createGraphicsPipeline } from '../../../engine/Gpu.js';
import { createShaderModule } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';
import { CloudTargets } from '../resources/CloudTargets.js';

/**
 * The fast cloud integrator (RenderQuality.Fast): draws the main cloud layer into a
 * cloud target with one ray-march per pixel. All the work happens in `shaders/cloud_march.frag.wgsl`.
 */
export class CloudMarchPass {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout - Layout of bind group 0 (per-frame uniforms).
	 * @param {CloudResources} resources
	 * @return {Promise<CloudMarchPass>}
	 */
	static async create( device, frameLayout, resources ) {

		const [ vertex, fragment ] = await Promise.all( [
			CloudShaders.load( 'clouds.vert.wgsl' ).then( code => createShaderModule( device, code, 'clouds.vert' ) ),
			CloudShaders.load( 'cloud_march.frag.wgsl' ).then( code => createShaderModule( device, code, 'cloud_march.frag' ) ),
		] );
		return new CloudMarchPass( device, frameLayout, resources, vertex, fragment );

	}

	constructor( device, frameLayout, resources, vertex, fragment ) {

		this._resources = resources;
		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, resources.layout ] } );
		this._pipeline = createGraphicsPipeline( device, { label: 'cloud march', layout: this._layout, vertex, fragment, colorFormat: CloudTargets.ImageFormat } );

	}

	/**
	 * Records the draw. Must be called while rendering into a cloud target (see ColorTarget).
	 *
	 * @param {GPURenderPassEncoder} pass
	 * @param {GPUBindGroup} frameSet
	 */
	record( pass, frameSet ) {

		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameSet );
		pass.setBindGroup( 1, this._resources.set );
		pass.draw( 3, 1, 0, 0 );

	}

	dispose() {}

}
