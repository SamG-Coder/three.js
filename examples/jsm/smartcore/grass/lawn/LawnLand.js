/**
 * Land for the lawn to grow on, where the ground is not level and not the same lawn everywhere
 * (Lawn/LawnLand.cs). Whoever makes the land round the camera hands the lawn an object with:
 *
 *  - `side`: samples along the side of a square;
 *  - `levels`: how many squares there are;
 *  - `heights`: GPUTexture, two 32-bit floats a texel - the ground's height (m), and how deep water stands on it (m);
 *  - `covers`: GPUTexture, four 32-bit whole numbers a texel - what covers the ground, packed as LawnCover packs it;
 *  - `highest`: the highest the ground stands anywhere (m);
 *  - `window( level )`: what a square holds - [ x, y ] its first sample's place in the world's grid of samples at its spacing, z the spacing (m), w 1 if it holds anything;
 *  - `tryTile( x, z, ground )`: fills `ground` ({ height, slopeX, slopeZ, cover: Uint32Array(4), bare }) with the
 *    ground under one tile of the lawn - the square of GrassTileSize metres whose corner is at (x, z) tiles -
 *    or returns false if the land is not known there.
 *
 * The land is a number of squares of samples, each twice as coarse and twice as wide as the one
 * inside it, side by side in the two images, each square `side` texels square, sample i of a
 * square stored at place i mod `side`.
 */

/** The side of a tile of the lawn (m). */
export const GrassTileSize = 0.4;

/** A fresh record for `tryTile` to fill: the ground under a tile of the lawn, taken as flat. */
export function newTileGround() {

	return { height: 0, slopeX: 0, slopeZ: 0, cover: new Uint32Array( 4 ), bare: false };

}

/**
 * What covers the ground at a spot, as sixteen numbers of a byte each in four whole numbers
 * (a Uint32Array of 4): what the lawn's shaders read (include/land.wgsl, Cover). Whoever makes
 * land hands them on in this layout - the grass, then what lies on the ground, the other plants,
 * and the bare ground.
 */
export const LawnCover = {

	/** The longest grass that can be told (m): what a grass height of 255 means. */
	TallestGrass: 0.4,

	// Where each number is: its byte, counting from the lowest of the first whole number.
	GrassLiving: 0, GrassCover: 1, GrassPatchiness: 2, GrassHeight: 3,
	Tussocks: 4, Thatch: 5, Leaves: 6, Mulch: 7,
	Gravel: 8, Stones: 9, Weeds: 10, Creepers: 11,
	SoilMain: 12, SoilOther: 13, SoilOtherShare: 14, Cracks: 15,

	/** The kinds of soil, by the numbers they are told by (include/soils.wgsl). */
	Loam: 0,

	/** One of the numbers, 0 to 255. */
	get( cover, at ) {

		return ( cover[ at >> 2 ] >>> ( 8 * ( at & 3 ) ) ) & 0xFF;

	},

	/** The lawn's own cover, the same everywhere: from its settings, on loam. */
	of( lawn ) {

		return new Uint32Array( [
			bytes( lawn.vitality, lawn.cover, lawn.patchiness, lawn.bladeLength / LawnCover.TallestGrass ),
			bytes( 0, lawn.thatch, 0, 0 ),
			bytes( 0, 0, lawn.weeds, 0 ),
			LawnCover.Loam | LawnCover.Loam << 8,
		] );

	},

	/** A share, 0 to 1, as a byte. */
	byte( share ) {

		return Math.min( Math.max( Math.trunc( Math.fround( share * 255 ) + 0.5 ), 0 ), 255 );

	},

};

function bytes( a, b, c, d ) {

	return ( LawnCover.byte( a ) | LawnCover.byte( b ) << 8 | LawnCover.byte( c ) << 16 | LawnCover.byte( d ) << 24 ) >>> 0;

}
