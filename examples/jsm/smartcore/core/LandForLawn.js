/**
 * The land round the camera (Smart World) as the lawn takes it (Smart Grass): the modules know
 * nothing of each other, and meet here (Rendering/LandForLawn.cs). What covers the ground is
 * packed by the one in the layout the other reads.
 */

import { GrassTileSize } from '../grass/lawn/LawnLand.js';
import { FinestSpacing, Side } from '../world/LandAround.js';

/** The square of the land whose samples are a tile of the lawn apart. */
const TileLevel = Math.round( Math.log2( GrassTileSize / FinestSpacing ) );

const sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
const other = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
const spot = { x: 0, y: 0 };

export class LandForLawn {

	/**
	 * @param {LandAroundClient} land
	 * @param {LandImages} images
	 */
	constructor( land, images ) {

		this.land = land;
		this.images = images;

	}

	get side() {

		return Side;

	}

	get levels() {

		return this.land.levels;

	}

	get heights() {

		return this.images.heights;

	}

	get covers() {

		return this.images.covers;

	}

	get highest() {

		return this.land.highest;

	}

	window( level ) {

		return this.land.windows.subarray( level * 4, level * 4 + 4 );

	}

	/** The ground under one tile of the lawn, or false if the land is not known there. */
	tryTile( x, z, ground ) {

		const land = this.land;
		let corner, alongX, alongZ, held;

		if ( land.trySampleAt( TileLevel, x, z, sample ) ) {

			corner = sample.ground;
			held = land.trySampleAt( TileLevel, x + 1, z, other );
			alongX = other.ground;
			held = held && land.trySampleAt( TileLevel, x, z + 1, other );
			alongZ = other.ground;

		} else {

			held = false;

		}

		if ( ! held ) {

			// Out of that square's reach, for now (it follows the camera a moment behind): between the samples of whichever holds it.
			spot.x = x * GrassTileSize; spot.y = z * GrassTileSize;
			held = land.trySample( spot, sample );
			corner = sample.ground;
			spot.x = ( x + 1 ) * GrassTileSize;
			held = land.trySample( spot, other ) && held;
			alongX = other.ground;
			spot.x = x * GrassTileSize; spot.y = ( z + 1 ) * GrassTileSize;
			held = land.trySample( spot, other ) && held;
			alongZ = other.ground;

		}

		// Nothing grows or lies there, nor can: no grass and no patchiness to make some; nothing lying, no other plants.
		const cover = sample.cover;
		ground.bare = ( ( cover[ 0 ] >>> 8 ) & 0xFFFF ) === 0 && cover[ 1 ] === 0 && cover[ 2 ] === 0;
		ground.height = corner;
		ground.slopeX = ( alongX - corner ) / GrassTileSize;
		ground.slopeZ = ( alongZ - corner ) / GrassTileSize;
		ground.cover.set( cover );
		return held;

	}

}
