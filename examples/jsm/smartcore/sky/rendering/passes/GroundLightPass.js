import { createComputePipeline } from '../../../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule } from '../../../engine/Shaders.js';
import { CloudShaders } from '../CloudShaders.js';

/** Length in metres of the side of the square of ground the maps cover. */
export const AreaSize = 12000;

const Size = 512;
const GroupSize = 8; // must match @workgroup_size in ground_light.comp

/** MathF.Round: to the nearest whole number, halves to the even one. */
function round( value ) {

	const floor = Math.floor( value );
	const fraction = value - floor;
	if ( fraction < 0.5 ) return floor;
	if ( fraction > 0.5 ) return floor + 1;
	return floor % 2 === 0 ? floor : floor + 1;

}

/**
 * Compute pass that works out, for a square of ground around the camera, how much sunlight and
 * skylight arrives through the clouds (see `shaders/ground_light.comp.wgsl`). Whatever is drawn
 * on the ground is lit from these two maps, which is how cloud shadows cross it.
 */
export class GroundLightPass {

	/** Length in metres of the side of the square of ground the maps cover. */
	static AreaSize = AreaSize;

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} frameLayout - Layout of bind group 0 (per-frame uniforms).
	 * @param {CloudResources} resources
	 * @return {Promise<GroundLightPass>}
	 */
	static async create( device, frameLayout, resources ) {

		const code = await CloudShaders.load( 'ground_light.comp.wgsl' );
		const module = await createShaderModule( device, code, 'ground_light.comp' );
		return new GroundLightPass( device, frameLayout, resources, code, module );

	}

	constructor( device, frameLayout, resources, code, module ) {

		this._resources = resources;

		const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;

		/** Sunlight arriving on the ground. Ready for sampling once `record` has been recorded for the frame. @type {GPUTexture} */
		this.sun = device.createTexture( { label: 'sun on ground', size: [ Size, Size ], format: 'rgba16float', usage } );

		/** Skylight arriving on the ground. Ready when `sun` is. @type {GPUTexture} */
		this.sky = device.createTexture( { label: 'sky on ground', size: [ Size, Size ], format: 'rgba16float', usage } );

		this._setLayout = createBindGroupLayout( device, 2, [ code ] );
		this._layout = device.createPipelineLayout( { bindGroupLayouts: [ frameLayout, resources.layout, this._setLayout ] } );
		this._pipeline = createComputePipeline( device, this._layout, module, 'ground light' );

		this._set = device.createBindGroup( {
			label: 'ground light',
			layout: this._setLayout,
			entries: [
				{ binding: 0, resource: this.sun.createView() },
				{ binding: 1, resource: this.sky.createView() },
			],
		} );

	}

	/**
	 * Where to centre the maps for a camera: under it, moved to the nearest texel so that the maps
	 * slide by whole texels and the shadows in them do not shimmer as the camera moves.
	 *
	 * @param {Array<number>} cameraPosition - x, y, z.
	 * @return {Array<number>} x, z.
	 */
	static centreFor( cameraPosition ) {

		const texel = AreaSize / Size;
		return [ round( cameraPosition[ 0 ] / texel ) * texel, round( cameraPosition[ 2 ] / texel ) * texel ];

	}

	/**
	 * @param {GPUCommandEncoder} encoder
	 * @param {GPUBindGroup} frameSet
	 */
	record( encoder, frameSet ) {

		const pass = encoder.beginComputePass( { label: 'ground light' } );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, frameSet );
		pass.setBindGroup( 1, this._resources.set );
		pass.setBindGroup( 2, this._set );
		pass.dispatchWorkgroups( Size / GroupSize, Size / GroupSize, 1 );
		pass.end();

	}

	dispose() {

		this.sun.destroy();
		this.sky.destroy();

	}

}
