import { createGraphicsPipeline } from '../../../engine/Gpu.js';
import { createShaderModule } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';
import { beginColorTarget } from '../ColorTarget.js';

const Width = 256;
const Height = 144;

/**
 * Renders the clear-sky colour for every direction into a small panoramic lookup table
 * (`shaders/skyview.frag.wgsl`). The atmosphere is smooth, so a tiny texture is enough, and the
 * expensive scattering integral runs for ~37k texels instead of every screen pixel. It is redrawn
 * each frame because the sun moves.
 */
export class SkyViewPass {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout - Layout of bind group 0 (per-frame uniforms).
	 * @return {Promise<SkyViewPass>}
	 */
	static async create( device, frameLayout ) {

		const [ vertex, fragment ] = await Promise.all( [
			CloudShaders.loadFullscreenVertex().then( code => createShaderModule( device, code, 'fullscreen.vert' ) ),
			CloudShaders.load( 'skyview.frag.wgsl' ).then( code => createShaderModule( device, code, 'skyview.frag' ) ),
		] );
		return new SkyViewPass( device, frameLayout, vertex, fragment );

	}

	constructor( device, frameLayout, vertex, fragment ) {

		/** The sky lookup table (HDR). Ready for sampling once `record` has been recorded for the frame. @type {GPUTexture} */
		this.lut = device.createTexture( {
			label: 'sky view',
			size: [ Width, Height ],
			format: 'rgba16float',
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
		} );
		this._view = this.lut.createView();

		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ frameLayout ] } );
		this._pipeline = createGraphicsPipeline( device, { label: 'sky view', layout: this._layout, vertex, fragment, colorFormat: this.lut.format } );

	}

	/**
	 * @param {GPUCommandEncoder} encoder
	 * @param {GPUBindGroup} frameSet
	 */
	record( encoder, frameSet ) {

		const pass = beginColorTarget( encoder, this._view, false, 'sky view' );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameSet );
		pass.draw( 3, 1, 0, 0 );
		pass.end();

	}

	dispose() {

		this.lut.destroy();

	}

}
