// Port of SmartWorld/Land/LandAround.cs, and of the part of SmartWorld/Rendering/LandImages.cs
// that lays blocks out for the GPU (LandImages.Write: here writeArrivals). Floats are single
// precision throughout (see Noise.js).
//
// ---- How the work is done here ----
//
// In the C# the blocks of land are made on background threads and a square moves on only once
// all of its new blocks are ready. Here the whole of it - the map and the LandAround - is meant to
// live in ONE Web Worker (LandAroundWorker.js): what the threads did is `work( milliseconds )`,
// which makes waiting blocks for so long and comes back, so that the worker can hear where the
// camera has got to between slices. `update( around )` is the C#'s Update unchanged: a square
// moves only when every block it needs is made, and `arrivals` then lists all of them. The worker
// posts each update's arrivals together with every square's window in one message, and the main
// thread (LandAroundClient.js) takes a message in whole between two frames: nothing is ever
// drawn half old and half new.
//
// ---- What the GPU is given (LandImages.cs) ----
//
// Two images, each ( Side * levels ) texels wide and Side texels high (3840 by 256 for the usual
// 15 squares). The squares lie side by side, finest first: square `level` is the columns
// level * Side to level * Side + Side - 1. Within a square the samples are wrapped round: the
// sample at place ( i, j ) of the world's grid of samples at that square's spacing (which lies at
// x = i * spacing, z = j * spacing metres) is the texel ( level * Side + ( i & ( Side - 1 ) ), j & ( Side - 1 ) ).
// Read them texel by texel (texelFetch; nearest, no mipmaps, no filtering).
//
//   heights  two 32-bit floats a texel (Vulkan R32G32_SFLOAT; WebGL2 RG32F: format RG, type FLOAT;
//            WebGPU rg32float; three.js RGFormat + FloatType)
//              R  the ground's height (m; 0 is the level of the sea)
//              G  how deep water stands on it (m; 0 where there is none)
//
//   covers   four 32-bit whole numbers a texel (Vulkan R32G32B32A32_UINT; WebGL2 RGBA32UI: format
//            RGBA_INTEGER, type UNSIGNED_INT; WebGPU rgba32uint; three.js RGBAIntegerFormat +
//            UnsignedIntType, internalFormat 'RGBA32UI'; a usampler2D in the shader)
//              R = A, G = B, B = C, A = D of GroundCover.pack() - see GroundCover.js: sixteen
//              bytes, byte 0 the lowest of each whole number:
//              R  grass living, grass cover, grass patchiness, grass height (255 = 0.4 m)
//              G  tussocks, thatch, leaves, mulch
//              B  gravel, stones, weeds, creepers
//              A  soil main (0 to 5), soil other (0 to 5), soil other share, cracks
//
//   window( level )  a vec4 for each square (a uniform array for the shader):
//              x, y  the place ( i, j ) in the world's grid of samples at that square's spacing of
//                    the first sample it holds (always a multiple of BlockSide; it holds i to i + Side - 1)
//              z     the spacing (m): 0.05 * 2^level
//              w     1 if it holds anything yet, otherwise 0
//
// A block that has come in is BlockSide by BlockSide texels at
// ( level * Side + placeX * BlockSide, placeZ * BlockSide ), row by row.

import { GroundCovers } from './GroundCovers.js';
import { Biome } from './Biome.js';
import { WorldTile } from './WorldMap.js';
import { BiomeMap } from './BiomeMap.js';

const f = Math.fround;

/** Samples along the side of each square. */
export const Side = 256;

/** Samples along the side of a block: what is made at a time. */
export const BlockSide = 32;

/** Blocks along the side of a square. */
export const BlocksAcross = Side / BlockSide;

/** The distance between samples in the finest square (m). */
export const FinestSpacing = f( 0.05 );

/** How far below a bank the water's surface is still told (m): see where a block is made. */
const BankKept = 4;

/** How many squares, unless told otherwise: enough to reach about a hundred kilometres. */
export const DefaultLevels = 15;

/** The most blocks taken in a frame: a square that would go over waits for the next. */
export const MostPerFrame = 192;

/** How deep water may be before one swims in it rather than wades (m). */
export const Wading = 0.5;

export const BlockSamples = BlockSide * BlockSide;

/** float.MinValue */
const FloatMin = - f( 3.4028234663852886e38 );

/** The distance between samples of a square (m). */
export function spacingOf( level ) {

	return f( FinestSpacing * ( 1 << level ) );

}

/** A block as made: the ground, the water on it and what covers it, row by row. */
export class Block {

	constructor() {

		this.ground = new Float32Array( BlockSamples );
		this.depth = new Float32Array( BlockSamples );
		/** Four whole numbers a sample: A, B, C, D of GroundCover.pack(). */
		this.cover = new Uint32Array( BlockSamples * 4 );

	}

}

/**
 * A block that has come into a square this frame, for whoever keeps a copy elsewhere (on the GPU):
 * { level, placeX, placeZ, block } - the square, and where the block is stored in it, in blocks
 * (0 to BlocksAcross - 1) each way.
 * @typedef {{ level: number, placeX: number, placeZ: number, block: Block }} Arrived
 */

class Square {

	constructor( index ) {

		this.index = index;
		this.spacing = spacingOf( index );
		this.blockLength = f( BlockSide * this.spacing );

		/** The first block of what it holds, in blocks; whether it holds anything yet. */
		this.shownX = 0; this.shownZ = 0;
		this.holds = false;

		/** The first block of what it ought to hold, where the point is now. */
		this.wantedX = 0; this.wantedZ = 0;

		this.ground = new Float32Array( Side * Side );
		this.depth = new Float32Array( Side * Side );
		this.cover = new Uint32Array( Side * Side * 4 );

	}

	firstX( atX ) {

		return ( Math.floor( f( atX / this.blockLength ) ) | 0 ) - BlocksAcross / 2;

	}

	wants( x, z ) {

		return x >= this.wantedX && x < this.wantedX + BlocksAcross && z >= this.wantedZ && z < this.wantedZ + BlocksAcross;

	}

	has( x, z ) {

		return this.holds && x >= this.shownX && x < this.shownX + BlocksAcross && z >= this.shownZ && z < this.shownZ + BlocksAcross;

	}

}

/** A block of one square, by where it is in that square's grid of blocks (the C#'s BlockAt), as the key it is kept under. */
function keyOf( level, x, z ) {

	return level + ',' + x + ',' + z;

}

function place( block ) {

	return block & ( BlocksAcross - 1 );

}

function highestIn( square ) {

	let highest = FloatMin;
	const ground = square.ground, depth = square.depth;
	for ( let n = 0; n < ground.length; n ++ ) {

		highest = Math.max( highest, f( ground[ n ] + depth[ n ] ) );

	}

	return highest;

}

function bilinear( values, x0, x1, z0, z1, fu, fv ) {

	const near = f( values[ x0 + z0 ] + f( f( values[ x1 + z0 ] - values[ x0 + z0 ] ) * fu ) );
	const far = f( values[ x0 + z1 ] + f( f( values[ x1 + z1 ] - values[ x0 + z1 ] ) * fu ) );
	return f( near + f( f( far - near ) * fv ) );

}

const now = () => performance.now();

/**
 * The land round a point - where the camera is - worked out from a map and kept ready to draw and
 * to walk on: a number of squares of samples, one inside the other, each twice as coarse and
 * twice as wide as the one inside it. The finest has a sample every 5 cm (two inches) and reaches
 * a few metres; the coarsest has one every 800 m and reaches a hundred kilometres. Each sample
 * holds the ground's height, how deep water stands on it, and what covers it (GroundCover).
 *
 * A square is made of blocks of 32 by 32 samples. As the point moves the squares follow it a
 * block at a time; the blocks that come into a square are made in slices of time (work()), and
 * the square moves only once all of them are ready - so what is drawn is never half old and half
 * new. A square is stored in place: a block that comes in takes the place of the one that went
 * out on the other side (it wraps round), so nothing else is moved or made again.
 */
export class LandAround {

	/**
	 * @param {import('./WorldMap.js').WorldMap} map
	 * @param {{x: number, y: number}} around Where the point is (x, z; m).
	 * @param {number} [levels] How many squares.
	 * @param {boolean} [fillNow] True, as the C# does: all of it is made at once, here and now,
	 * before this comes back (some seconds: see the test), and `arrivals` holds every block. False:
	 * every block is put in the queue instead - the widest square first, so that there is soon
	 * something to see - and the squares come in through work() and update() as any later block does.
	 */
	constructor( map, around, levels = DefaultLevels, fillNow = true ) {

		this._map = map;
		this._covers = new GroundCovers( map instanceof BiomeMap ? map.seed : 0 );
		this._squares = [];
		for ( let level = 0; level < levels; level ++ ) {

			this._squares.push( new Square( level ) );

		}

		/** Blocks made and not yet taken into their square, or still to make (null), by keyOf(): { level, x, z, block }. */
		this._made = new Map();
		/** Blocks waiting to be made, first come first made. */
		this._jobs = [];
		this._nextJob = 0;
		/** @type {Arrived[]} */
		this._arrived = [];
		this._tile = new WorldTile( BlockSide + 2 );
		this._sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };

		/** The highest the ground stands anywhere in the widest square (m). */
		this.highest = 0;

		const aroundX = f( around.x ), aroundY = f( around.y );
		for ( const square of this._squares ) {

			square.wantedX = square.firstX( aroundX );
			square.wantedZ = square.firstX( aroundY );

		}

		if ( fillNow ) {

			// All of it at once to begin with.
			for ( const square of this._squares ) {

				for ( let z = square.wantedZ; z < square.wantedZ + BlocksAcross; z ++ ) {

					for ( let x = square.wantedX; x < square.wantedX + BlocksAcross; x ++ ) {

						this._take( square.index, x, z, this._make( square.index, x, z ) );

					}

				}

				square.shownX = square.wantedX; square.shownZ = square.wantedZ; square.holds = true;

			}

			this.highest = highestIn( this._squares[ levels - 1 ] );

		} else {

			for ( let level = levels - 1; level >= 0; level -- ) {

				const square = this._squares[ level ];
				for ( let z = square.wantedZ; z < square.wantedZ + BlocksAcross; z ++ ) {

					for ( let x = square.wantedX; x < square.wantedX + BlocksAcross; x ++ ) {

						this._ask( level, x, z );

					}

				}

			}

		}

	}

	/** The map the land is made from. */
	get map() {

		return this._map;

	}

	/** How many squares there are. */
	get levels() {

		return this._squares.length;

	}

	/** Samples along the side of a square. */
	get side() {

		return Side;

	}

	/** The blocks that came into a square since update() was last called (or since the land was made), all of them before any of them is drawn. */
	get arrivals() {

		return this._arrived;

	}

	/** How many blocks are waiting to be made. */
	get waiting() {

		return this._jobs.length - this._nextJob;

	}

	/** True while any square is not yet where the point is: there is more to make, or to take in at the next update(). */
	get behind() {

		return this._squares.some( square => ! square.holds || square.shownX !== square.wantedX || square.shownZ !== square.wantedZ );

	}

	/** True once every square holds something. */
	get whole() {

		return this._squares.every( square => square.holds );

	}

	/**
	 * What a square holds: x and y the first sample's place in the world's grid of samples at that
	 * square's spacing (sample i is at i times the spacing), z the spacing (m), w 1 if it holds
	 * anything. The samples are stored wrapped round: sample i at place i mod Side.
	 * @param {number} level
	 * @param {Float32Array|number[]} [into] Where to write the four numbers; a new Float32Array of four if not given.
	 * @param {number} [at] Their place in it.
	 */
	window( level, into = new Float32Array( 4 ), at = 0 ) {

		const square = this._squares[ level ];
		into[ at ] = square.shownX * BlockSide;
		into[ at + 1 ] = square.shownZ * BlockSide;
		into[ at + 2 ] = square.spacing;
		into[ at + 3 ] = square.holds ? 1 : 0;
		return into;

	}

	/** Every square's window, four floats each, finest first: what a shader takes as an array of vec4. */
	windows( into = new Float32Array( this._squares.length * 4 ) ) {

		for ( let level = 0; level < this._squares.length; level ++ ) {

			this.window( level, into, level * 4 );

		}

		return into;

	}

	/**
	 * Follows the point: asks for the blocks that come into reach, and moves each square whose
	 * blocks are all ready. Call once a frame (or once a slice); then `arrivals` says what came in.
	 * @param {{x: number, y: number}} around
	 */
	update( around ) {

		const aroundX = f( around.x ), aroundY = f( around.y );
		this._arrived = [];
		const made = this._made;
		for ( const square of this._squares ) {

			const firstX = square.firstX( aroundX ), firstZ = square.firstX( aroundY );
			square.wantedX = firstX; square.wantedZ = firstZ;
			if ( square.holds && square.shownX === firstX && square.shownZ === firstZ ) {

				continue;

			}

			let missing = 0, coming = 0;
			for ( let z = firstZ; z < firstZ + BlocksAcross; z ++ ) {

				for ( let x = firstX; x < firstX + BlocksAcross; x ++ ) {

					if ( square.has( x, z ) ) {

						continue;

					}

					coming ++;
					const entry = made.get( keyOf( square.index, x, z ) );
					if ( entry !== undefined && entry.block !== null ) {

						continue;

					}

					missing ++;
					if ( entry === undefined ) {

						this._ask( square.index, x, z );

					}

				}

			}

			if ( missing > 0 || this._arrived.length + coming > MostPerFrame ) {

				continue;   // not yet: it keeps what it has, and a coarser square stands in where it does not reach

			}

			for ( let z = firstZ; z < firstZ + BlocksAcross; z ++ ) {

				for ( let x = firstX; x < firstX + BlocksAcross; x ++ ) {

					if ( ! square.has( x, z ) ) {

						const key = keyOf( square.index, x, z ), entry = made.get( key );
						if ( entry !== undefined ) {

							made.delete( key );
							if ( entry.block !== null ) {

								this._take( square.index, x, z, entry.block );

							}

						}

					}

				}

			}

			square.shownX = firstX; square.shownZ = firstZ; square.holds = true;
			if ( square.index === this._squares.length - 1 ) {

				this.highest = highestIn( square );

			}

		}

		// Blocks made for places the point has since left behind are not wanted.
		for ( const [ key, entry ] of made ) {

			if ( entry.block !== null && ! this._squares[ entry.level ].wants( entry.x, entry.z ) ) {

				made.delete( key );

			}

		}

	}

	/**
	 * Makes blocks that are waiting, for so long - what the C#'s background threads do (Work).
	 * @param {number} [milliseconds] How long to go on for; at least one block is made if any waits. Infinity: until none waits.
	 * @returns {number} How many blocks still wait.
	 */
	work( milliseconds = Infinity ) {

		const until = milliseconds === Infinity ? Infinity : now() + milliseconds;
		const jobs = this._jobs, made = this._made;
		while ( this._nextJob < jobs.length ) {

			const entry = jobs[ this._nextJob ++ ];
			const key = keyOf( entry.level, entry.x, entry.z );
			if ( made.get( key ) !== entry ) {

				continue;   // (taken out since: update() has asked again, or not)

			}

			if ( ! this._squares[ entry.level ].wants( entry.x, entry.z ) ) {

				made.delete( key );   // the point has moved on before its turn came
				continue;

			}

			entry.block = this._make( entry.level, entry.x, entry.z );
			if ( now() >= until ) {

				break;

			}

		}

		if ( this._nextJob === jobs.length ) {

			jobs.length = 0; this._nextJob = 0;

		}

		return jobs.length - this._nextJob;

	}

	/**
	 * The next block waiting to be made, for whoever makes blocks elsewhere (a pool of workers:
	 * LandAroundWorker.js) - taken out of the queue, to be handed back with `finish`; null if none
	 * waits. (Not in the C#, whose threads share the land.)
	 * @returns {?{ level: number, x: number, z: number, block: ?Block }}
	 */
	nextJob() {

		const jobs = this._jobs, made = this._made;
		let found = null;
		while ( found === null && this._nextJob < jobs.length ) {

			const entry = jobs[ this._nextJob ++ ];
			const key = keyOf( entry.level, entry.x, entry.z );
			if ( made.get( key ) !== entry ) {

				continue;   // (taken out since: update() has asked again, or not)

			}

			if ( ! this._squares[ entry.level ].wants( entry.x, entry.z ) ) {

				made.delete( key );   // the point has moved on before its turn came
				continue;

			}

			found = entry;

		}

		if ( this._nextJob === jobs.length ) {

			jobs.length = 0; this._nextJob = 0;

		}

		return found;

	}

	/** Hands back a block made elsewhere for a job `nextJob` gave: the next update() takes it into its square. */
	finish( entry, block ) {

		entry.block = block;

	}

	/** Works out a block (as work() does, for a job of `nextJob`). */
	makeBlock( level, x, z ) {

		return this._make( level, x, z );

	}

	/** Puts a block in the queue of those to make. */
	_ask( level, x, z ) {

		const entry = { level, x, z, block: null };
		this._made.set( keyOf( level, x, z ), entry );
		this._jobs.push( entry );

	}

	/** Puts a block into its square, and into the list of what has come in. */
	_take( level, x, z, block ) {

		const square = this._squares[ level ];
		const placeX = place( x ), placeZ = place( z );
		for ( let row = 0; row < BlockSide; row ++ ) {

			const to = placeX * BlockSide + ( placeZ * BlockSide + row ) * Side, from = row * BlockSide;
			square.ground.set( block.ground.subarray( from, from + BlockSide ), to );
			square.depth.set( block.depth.subarray( from, from + BlockSide ), to );
			square.cover.set( block.cover.subarray( from * 4, ( from + BlockSide ) * 4 ), to * 4 );

		}

		this._arrived.push( { level, placeX, placeZ, block } );

	}

	/** Works out a block: the map's ground at its samples, and what covers it there. */
	_make( level, x, z ) {

		// One sample more all round than the block has, for the slope at its edges.
		const Across = BlockSide + 2;
		const tile = this._tile;
		const spacing = spacingOf( level );
		tile.spacing = spacing;
		tile.origin.x = f( f( x * BlockSide - 1 ) * spacing );
		tile.origin.y = f( f( z * BlockSide - 1 ) * spacing );
		this._map.fill( tile );

		const block = new Block();
		const covers = this._covers, All = Biome.All, twice = f( 2 * spacing );
		const height = tile.height, water = tile.water, surface = tile.level;
		for ( let row = 0; row < BlockSide; row ++ ) {

			for ( let column = 0; column < BlockSide; column ++ ) {

				const from = column + 1 + ( row + 1 ) * Across, to = column + row * BlockSide;
				const ground = height[ from ];
				const depth = water[ from ] > ground ? f( water[ from ] - ground ) : 0;

				// (Not in the original, which keeps 0 for dry ground.) On a bank the depth is kept as less
				// than nothing: how far the water's surface lies below the ground. Between a sample under
				// water and one on the bank the water's edge is then where the ground meets the surface -
				// the same place whatever the distance between samples - and not a share of the way that
				// changed with it, so that a river was narrower in every coarser square. Whoever reads a
				// depth takes less than nothing for none.
				// (Where no water is told of near the spot it is kept as far down as is told - unless a sample
				// next to it is under water, as between coarse samples one may be: then as nothing, as the
				// original has it, or the water's edge would be drawn in toward the wet sample.)
				let kept = depth;
				if ( ! ( depth > 0 ) ) {

					if ( surface[ from ] > - Infinity ) {

						kept = Math.max( f( surface[ from ] - ground ), - BankKept );

					} else {

						const wetBeside = water[ from - 1 ] > height[ from - 1 ] || water[ from + 1 ] > height[ from + 1 ]
							|| water[ from - Across ] > height[ from - Across ] || water[ from + Across ] > height[ from + Across ]
							|| water[ from - Across - 1 ] > height[ from - Across - 1 ] || water[ from - Across + 1 ] > height[ from - Across + 1 ]
							|| water[ from + Across - 1 ] > height[ from + Across - 1 ] || water[ from + Across + 1 ] > height[ from + Across + 1 ];
						kept = wetBeside ? 0 : - BankKept;

					}

				}
				const slopeX = f( f( height[ from + 1 ] - height[ from - 1 ] ) / twice );
				const slopeY = f( f( height[ from + Across ] - height[ from - Across ] ) / twice );
				block.ground[ to ] = ground;
				block.depth[ to ] = kept;
				covers.at(
					tile.spotX( column + 1 ), tile.spotY( row + 1 ), All[ tile.biome[ from ] ], All[ tile.other[ from ] ], f( tile.otherShare[ from ] / 254 ),
					f( tile.wet[ from ] / 255 ), f( Math.sqrt( f( f( slopeX * slopeX ) + f( slopeY * slopeY ) ) ) ), depth, spacing ).pack( block.cover, to * 4 );

			}

		}

		return block;

	}

	// ---- Asking about a spot ----

	/**
	 * The ground, the depth of water on it and what covers it at a spot, from the finest square that holds it.
	 * @param {{x: number, y: number}} spot
	 * @param {{ ground: number, depth: number, cover: Uint32Array }} [into] Written to: the ground's
	 * height (m), how deep water stands on it (m), and the four whole numbers of the cover (nothing but
	 * noughts where no square holds the spot). One kept by the land, used over again, if not given.
	 * @returns {boolean} False if no square holds the spot: the ground and depth are then the map's own.
	 */
	trySample( spot, into = this._sample ) {

		return sampleSquares( this._squares, f( spot.x ), f( spot.y ), into ) || this._fromMap( spot, into );

	}

	_fromMap( spot, into ) {

		const point = this._map.at( spot );
		into.ground = point.height;
		into.depth = point.underWater ? f( point.water - point.height ) : 0;
		into.cover.fill( 0 );
		return false;

	}

	/**
	 * One sample of a square, by its place in the world's grid of samples at that square's spacing - if the square holds it.
	 * @returns {boolean}
	 */
	trySampleAt( level, i, j, into = this._sample ) {

		return sampleAt( this._squares[ level ], i, j, into );

	}

	/** The height of the ground itself at a spot (m), under any water. */
	groundAt( spot ) {

		this.trySample( spot, this._sample );
		return this._sample.ground;

	}

	/**
	 * The height to stand at (m): the ground, or in water deeper than one can wade, a little under
	 * its surface - swimming. What the camera walks on.
	 */
	heightAt( spot ) {

		this.trySample( spot, this._sample );
		return f( this._sample.ground + Math.max( f( this._sample.depth - Wading ), 0 ) );

	}

	/** Nothing to give back here (the C# stops its threads): kept so that the two read alike. */
	dispose() {

		this._jobs.length = 0; this._nextJob = 0;
		this._made.clear();

	}

}

LandAround.Side = Side;
LandAround.BlockSide = BlockSide;
LandAround.BlocksAcross = BlocksAcross;
LandAround.FinestSpacing = FinestSpacing;
LandAround.DefaultLevels = DefaultLevels;
LandAround.MostPerFrame = MostPerFrame;
LandAround.spacingOf = spacingOf;

/**
 * TrySample(spot, ...) over the squares. (LandAroundClient.js does the same on the copy the main thread keeps.)
 */
export function sampleSquares( squares, spotX, spotY, into ) {

	for ( let level = 0; level < squares.length; level ++ ) {

		const square = squares[ level ];
		if ( ! square.holds ) {

			continue;

		}

		const u = f( f( spotX / square.spacing ) - f( square.shownX * BlockSide ) ), v = f( f( spotY / square.spacing ) - f( square.shownZ * BlockSide ) );
		if ( u < 0 || v < 0 || u >= Side - 1 || v >= Side - 1 ) {

			continue;

		}

		const i = Math.trunc( u ), j = Math.trunc( v );
		const fu = f( u - i ), fv = f( v - j );
		const x0 = ( square.shownX * BlockSide + i ) & ( Side - 1 ), x1 = ( x0 + 1 ) & ( Side - 1 );
		const row = ( square.shownZ * BlockSide + j ) & ( Side - 1 );
		const z0 = row * Side, z1 = ( ( row + 1 ) & ( Side - 1 ) ) * Side;
		into.ground = bilinear( square.ground, x0, x1, z0, z1, fu, fv );
		into.depth = bilinear( square.depth, x0, x1, z0, z1, fu, fv );
		const at = ( ( fu < 0.5 ? x0 : x1 ) + ( fv < 0.5 ? z0 : z1 ) ) * 4;
		into.cover[ 0 ] = square.cover[ at ]; into.cover[ 1 ] = square.cover[ at + 1 ]; into.cover[ 2 ] = square.cover[ at + 2 ]; into.cover[ 3 ] = square.cover[ at + 3 ];
		return true;

	}

	return false;

}

/** TrySample(level, i, j, ...) on one such square. */
export function sampleAt( square, i, j, into ) {

	const u = i - square.shownX * BlockSide, v = j - square.shownZ * BlockSide;
	if ( ! square.holds || u < 0 || v < 0 || u >= Side || v >= Side ) {

		into.ground = 0; into.depth = 0; into.cover.fill( 0 );
		return false;

	}

	const at = ( i & ( Side - 1 ) ) + ( j & ( Side - 1 ) ) * Side;
	into.ground = square.ground[ at ]; into.depth = square.depth[ at ];
	into.cover[ 0 ] = square.cover[ at * 4 ]; into.cover[ 1 ] = square.cover[ at * 4 + 1 ]; into.cover[ 2 ] = square.cover[ at * 4 + 2 ]; into.cover[ 3 ] = square.cover[ at * 4 + 3 ];
	return true;

}

/**
 * Lays blocks that have come in out for the GPU, as LandImages.Write lays them out in its staging
 * buffer - and as they can be posted from a worker (the three arrays' buffers are transferable):
 *
 *   places   Int32Array, three a block: level, placeX, placeZ. The block goes to the texels from
 *            ( level * Side + placeX * BlockSide, placeZ * BlockSide ), BlockSide by BlockSide.
 *   heights  Float32Array, BlockSamples * 2 a block: row by row, each sample its ground then its depth
 *            (block n from n * 2048: ready for texSubImage2D( ..., 32, 32, RG, FLOAT, heights.subarray( ... ) )).
 *   covers   Uint32Array, BlockSamples * 4 a block: row by row, each sample its A, B, C, D
 *            (block n from n * 4096: RGBA_INTEGER, UNSIGNED_INT).
 *
 * @param {Arrived[]} arrivals
 */
export function writeArrivals( arrivals ) {

	const count = arrivals.length;
	const places = new Int32Array( count * 3 );
	const heights = new Float32Array( count * BlockSamples * 2 );
	const covers = new Uint32Array( count * BlockSamples * 4 );
	for ( let n = 0; n < count; n ++ ) {

		const arrived = arrivals[ n ], block = arrived.block;
		places[ n * 3 ] = arrived.level; places[ n * 3 + 1 ] = arrived.placeX; places[ n * 3 + 2 ] = arrived.placeZ;
		const heightAt = n * BlockSamples * 2;
		for ( let at = 0; at < BlockSamples; at ++ ) {

			heights[ heightAt + 2 * at ] = block.ground[ at ];
			heights[ heightAt + 2 * at + 1 ] = block.depth[ at ];

		}

		covers.set( block.cover, n * BlockSamples * 4 );

	}

	return { places, heights, covers };

}
