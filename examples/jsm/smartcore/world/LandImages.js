/**
 * The land round the camera on the GPU (Rendering/LandImages.cs): two images, the squares side by
 * side, each Side texels square - the ground's height and the depth of water on it (two floats a
 * texel), and what covers the ground (four whole numbers a texel). What has come into the land is
 * copied in, a block at a time, before anything is drawn.
 */

import { BlockSide } from './LandAround.js';

export class LandImages {

	/**
	 * @param {GPUDevice} device
	 * @param {LandAroundClient} land
	 */
	constructor( device, land ) {

		this.device = device;
		const size = [ land.width, land.height ];
		const usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING;

		/** Two 32-bit floats a texel: the ground's height (m), and how deep water stands on it (m). */
		this.heights = device.createTexture( { label: 'land heights', size, format: 'rg32float', usage } );

		/** Four 32-bit whole numbers a texel: what covers the ground, packed. */
		this.covers = device.createTexture( { label: 'land covers', size, format: 'rgba32uint', usage } );

		this.update( land );

	}

	/** Copies the blocks that have come into the land since the last call to the GPU. */
	update( land ) {

		const queue = this.device.queue;
		const extent = [ BlockSide, BlockSide ];

		for ( const block of land.takeArrivals() ) {

			const origin = [ block.x, block.y ];
			queue.writeTexture( { texture: this.heights, origin }, block.heights, { bytesPerRow: BlockSide * 8 }, extent );
			queue.writeTexture( { texture: this.covers, origin }, block.covers, { bytesPerRow: BlockSide * 16 }, extent );

		}

	}

	dispose() {

		this.heights.destroy();
		this.covers.destroy();

	}

}
