import { createGeneratedImage } from '../../../engine/Gpu.js';
import { CloudShaders } from '../CloudShaders.js';

/**
 * The tiling noise textures every cloud is carved from. They are generated once at start-up by
 * compute shaders (a fraction of a second) and only sampled afterwards.
 */
export class NoiseTextures {

	/**
	 * @param {GPUDevice} device
	 * @return {Promise<NoiseTextures>}
	 */
	static async create( device ) {

		const noise = new NoiseTextures();

		[ noise.shape, noise.detail, noise.planar ] = await Promise.all( [
			CloudShaders.load( 'noise_shape.comp.wgsl' ).then( code => createGeneratedImage( device, code, [ 256, 256, 256 ], 4, 'noise_shape' ) ),
			CloudShaders.load( 'noise_detail.comp.wgsl' ).then( code => createGeneratedImage( device, code, [ 128, 128, 128 ], 4, 'noise_detail' ) ),
			CloudShaders.load( 'noise_planar.comp.wgsl' ).then( code => createGeneratedImage( device, code, [ 512, 512, 1 ], 8, 'noise_planar' ) ),
		] );

		return noise;

	}

	constructor() {

		/** 256³. R = Perlin-Worley (overall cloud shape), GBA = Worley at rising frequencies (billows). @type {GPUTexture} */
		this.shape = null;

		/** 128³. R = Perlin turbulence, GB = Worley cells; folds the smooth shapes into ragged, lumpy ones. @type {GPUTexture} */
		this.detail = null;

		/** 512². Assorted 2D noise for the weather map and the high cloud layer (see noise_planar.comp). @type {GPUTexture} */
		this.planar = null;

	}

	dispose() {

		this.shape.destroy();
		this.detail.destroy();
		this.planar.destroy();

	}

}
