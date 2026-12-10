/**
 * Swatches of each kind of ground, drawn once from straight above in full detail and kept: what
 * the far ground takes its look from (Rendering/GroundSwatches.cs; include/ground.wgsl reads them).
 */

import { createComputePipeline, generateMips, PushConstants, SceneTargets } from '../../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule, loadShader } from '../../engine/Shaders.js';
import { LawnCover } from '../lawn/LawnLand.js';

/** A swatch's side in texels, and how many mip levels it has. */
export const Side = 512;
export const Mips = 10;

/** The metres of ground a swatch repeats over. */
export const Tile = 2;

/** The side of the square of ground drawn for one (m), and in pixels. */
export const Drawn = 2.5;
export const DrawnPixels = 640;

/** What covers the ground of a swatch: one kind of soil, and shares (0 to 1) of what else, by LawnCover's places. */
function cover( soil, ...parts ) {

	const words = new Uint32Array( 4 );
	words[ 3 ] = soil | soil << 8;

	for ( const [ at, share ] of parts ) {

		const value = Math.min( Math.max( Math.trunc( Math.fround( share * 255 ) + 0.5 ), 0 ), 255 );
		words[ at >> 2 ] |= value << ( 8 * ( at & 3 ) );

	}

	return words;

}

const GrassHeight = Math.fround( Math.fround( 0.05 ) / Math.fround( LawnCover.TallestGrass ) );

/** The kinds of ground there is a swatch of, in the order of the image's layers. */
export const Kinds = [
	{ name: 'loam', cover: cover( 0 ) },
	{ name: 'crust', cover: cover( 1, [ LawnCover.Cracks, 1 ] ) },
	{ name: 'sandy soil', cover: cover( 2 ) },
	{ name: 'sand', cover: cover( 3 ) },
	{ name: 'stone', cover: cover( 4 ) },
	{ name: 'snow', cover: cover( 5 ) },
	{ name: 'living grass', cover: cover( 0, [ LawnCover.GrassLiving, 1 ], [ LawnCover.GrassCover, 1 ], [ LawnCover.GrassHeight, GrassHeight ] ) },
	{ name: 'dead grass', cover: cover( 0, [ LawnCover.GrassLiving, 0 ], [ LawnCover.GrassCover, 1 ], [ LawnCover.GrassHeight, GrassHeight ] ) },
	{ name: 'thatch', cover: cover( 0, [ LawnCover.Thatch, 1 ] ) },
	{ name: 'leaves', cover: cover( 0, [ LawnCover.Leaves, 1 ] ) },
	{ name: 'mulch', cover: cover( 0, [ LawnCover.Mulch, 1 ] ) },
	{ name: 'gravel', cover: cover( 3, [ LawnCover.Gravel, 1 ] ) },
	{ name: 'stones', cover: cover( 3, [ LawnCover.Stones, 1 ] ) },
	{ name: 'creepers', cover: cover( 0, [ LawnCover.GrassLiving, 1 ], [ LawnCover.Creepers, 1 ] ) },
];

export class GroundSwatches {

	/**
	 * @param {GPUDevice} device
	 * @param {number} samples - Samples per pixel a swatch is drawn with: the scene's.
	 * @return {Promise<GroundSwatches>}
	 */
	static async create( device, samples ) {

		const swatches = new GroundSwatches( device, samples );
		const code = await loadShader( new URL( '../shaders/swatch_resolve.comp.wgsl', import.meta.url ) );
		swatches._layout = createBindGroupLayout( device, 0, [ code ] );
		swatches._pipeline = createComputePipeline(
			device, device.createPipelineLayout( { bindGroupLayouts: [ swatches._layout ] } ), await createShaderModule( device, code, 'swatch_resolve.comp' ), 'swatch resolve' );
		swatches._group = device.createBindGroup( {
			layout: swatches._layout,
			entries: [
				{ binding: 0, resource: swatches._drawn.colorView },
				{ binding: 1, resource: swatches._flat.createView( { dimension: '2d-array' } ) },
				swatches._push.entry,
			],
		} );
		return swatches;

	}

	constructor( device, samples ) {

		this.device = device;
		const layers = Kinds.length;

		/** The swatches: a layer for each kind, with its mip levels. */
		this.image = device.createTexture( {
			label: 'ground swatches', size: [ Side, Side, layers ], format: 'rgba16float', mipLevelCount: Mips,
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
		} );
		this._flat = device.createTexture( {
			label: 'ground swatches, flat', size: [ Side, Side, layers ], format: 'rgba16float',
			usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
		} );
		this._drawn = new SceneTargets( device, { width: DrawnPixels, height: DrawnPixels }, samples );
		this._push = new PushConstants( device, 4 );
		this._constants = new ArrayBuffer( 20 );

		/** The swatch made next; past the last once all are made. */
		this.next = 0;

		// Until they are made, the swatches are plain: nothing to look at, but something to bind.
		const encoder = device.createCommandEncoder();

		for ( let layer = 0; layer < layers; layer ++ ) {

			for ( let level = 0; level < Mips; level ++ ) {

				const view = this.image.createView( { dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 } );
				encoder.beginRenderPass( { colorAttachments: [ { view, loadOp: 'clear', storeOp: 'store', clearValue: [ 1, 1, 1, 1 ] } ] } ).end();

			}

		}

		device.queue.submit( [ encoder.finish() ] );

	}

	/** True once every swatch is made. */
	get ready() {

		return this.next >= Kinds.length;

	}

	/** Where a swatch's square of ground is drawn before it is made into the swatch. */
	get target() {

		if ( this._drawn === null ) throw new Error( 'The swatches are made.' );
		return this._drawn;

	}

	/**
	 * After the next kind's square of ground has been drawn into `target`: records making it into
	 * its swatch - and, once the last is made, the levels below, from the top, for every layer.
	 */
	resolve( encoder ) {

		const constants = new DataView( this._constants );
		constants.setInt32( 0, this.next, true );
		constants.setInt32( 4, Side, true );
		constants.setInt32( 8, DrawnPixels, true );
		constants.setFloat32( 12, Tile, true );
		constants.setFloat32( 16, Drawn, true );
		this._push.reset();
		const offset = this._push.push( new Uint8Array( this._constants ) );
		this._push.upload();

		const pass = encoder.beginComputePass( { label: 'swatch resolve' } );
		pass.setPipeline( this._pipeline );
		pass.setBindGroup( 0, this._group, [ offset ] );
		pass.dispatchWorkgroups( Side / 8, Side / 8, 1 );
		pass.end();

		// Into the swatches' top level.
		encoder.copyTextureToTexture( { texture: this._flat, origin: [ 0, 0, this.next ] }, { texture: this.image, origin: [ 0, 0, this.next ] }, [ Side, Side, 1 ] );
		this.next ++;

		if ( this.ready ) generateMips( this.device, encoder, this.image );

	}

	/** Lets go of what was only needed to make them. */
	done() {

		this._drawn?.dispose();
		this._drawn = null;
		this._flat?.destroy();
		this._flat = null;

	}

	dispose() {

		this._drawn?.dispose();
		this._flat?.destroy();
		this.image.destroy();

	}

}
