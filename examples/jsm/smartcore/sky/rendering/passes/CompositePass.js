import { createGraphicsPipeline, samplersOf } from '../../../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';
import { CloudTargets } from '../resources/CloudTargets.js';

/**
 * The picture of the sky: clear sky, sun, high clouds, the main cloud layer from a cloud target
 * and sun glare, drawn with one full-screen triangle. All the work happens in `shaders/composite.frag.wgsl`.
 */
export class CompositePass {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout - Layout of bind group 0 (per-frame uniforms).
	 * @param {CloudResources} resources
	 * @param {CloudTargets} targets
	 * @param {string} colorFormat - Format of the image the pass draws into.
	 * @return {Promise<CompositePass>}
	 */
	static async create( device, frameLayout, resources, targets, colorFormat ) {

		const [ vertex, code ] = await Promise.all( [
			CloudShaders.load( 'clouds.vert.wgsl' ).then( source => createShaderModule( device, source, 'clouds.vert' ) ),
			CloudShaders.load( 'composite.frag.wgsl' ),
		] );
		const fragment = await createShaderModule( device, code, 'composite.frag' );
		return new CompositePass( device, frameLayout, resources, targets, colorFormat, code, vertex, fragment );

	}

	constructor( device, frameLayout, resources, targets, colorFormat, code, vertex, fragment ) {

		this._device = device;
		this._resources = resources;

		// Group 2: the cloud layer to composite. One group per cloud target, since they alternate.
		this._setLayout = createBindGroupLayout( device, 2, [ code ] );
		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, resources.layout, this._setLayout ] } );
		this._sets = new Array( CloudTargets.Count );

		this.setTargets( targets );
		this._pipeline = createGraphicsPipeline( device, { label: 'composite', layout: this._layout, vertex, fragment, colorFormat } );

	}

	/** Points the pass at (re)created cloud targets. */
	setTargets( targets ) {

		for ( let i = 0; i < this._sets.length; i ++ ) {

			this._sets[ i ] = this._device.createBindGroup( {
				label: `cloud layer ${ i }`,
				layout: this._setLayout,
				entries: [
					{ binding: 0, resource: targets.view( i ) },
					{ binding: 32, resource: samplersOf( this._device ).linearClamp },
				],
			} );

		}

	}

	/**
	 * Records the draw. Must be called while rendering into the sky picture (see ColorTarget).
	 *
	 * @param {GPURenderPassEncoder} pass
	 * @param {GPUBindGroup} frameSet
	 * @param {number} cloudTargetIndex - Which cloud target holds this frame's cloud layer.
	 */
	record( pass, frameSet, cloudTargetIndex ) {

		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameSet );
		pass.setBindGroup( 1, this._resources.set );
		pass.setBindGroup( 2, this._sets[ cloudTargetIndex ] );
		pass.draw( 3, 1, 0, 0 );

	}

	dispose() {}

}
