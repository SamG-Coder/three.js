// The main thread's side of the land round the camera: what LandForLawn.cs / ILawnLand and IGround
// ask of LandAround in the C#, answered from a copy of the land that a worker makes
// (LandAroundWorker.js, LandAround.js). The copy is kept as the two images the GPU is given, so it
// is both what a shader samples and what the camera walks on.
//
//   const worker = new Worker( new URL( './LandAroundWorker.js', import.meta.url ), { type: 'module' } );
//   const land = new LandAroundClient( worker, { seed: 7 } );
//   const start = await land.ready;                    // where the camera stands: { x, y }
//   ...each frame:
//   land.update( { x: camera.position.x, y: camera.position.z } );
//   for ( const block of land.takeArrivals() ) { /* texSubImage2D block.heights, block.covers at ( block.x, block.y ) */ }
//   uniforms.windows.value = land.windows;             // with the textures: the two belong together
//   camera.position.y = land.heightAt( { x, y } ) + eyeHeight;

import { Side, BlockSide, BlockSamples, DefaultLevels, Wading, spacingOf } from './LandAround.js';

const f = Math.fround;

export class LandAroundClient {

	/**
	 * @param {Worker} worker A worker running LandAroundWorker.js (a browser's, or node:worker_threads').
	 * @param {object} [options] What the worker's 'init' message takes - map ('biomes' or 'flat'), seed,
	 * settings, around, near, levels, fillNow, slice - and:
	 * @param {import('./WorldMap.js').WorldMap} [options.fallback] A map of the same seed on this thread,
	 * asked about spots no square holds (as the C# asks its map): without one such a spot's ground is 0.
	 * @param {(land: LandAroundClient) => void} [options.onArrived] Called when blocks have come in.
	 */
	constructor( worker, options = {} ) {

		const { fallback = null, onArrived = null, ...init } = options;
		this._worker = worker;
		this._fallback = fallback;
		this._onArrived = onArrived;

		/** How many squares there are, and samples along the side of each. */
		this.levels = init.levels ?? DefaultLevels;
		this.side = Side;

		/** The width and height of the two images, in texels. */
		this.width = Side * this.levels;
		this.height = Side;

		/** The heights image: two floats a texel (ground, depth of water), row by row. See LandAround.js for the layout. */
		this.heights = new Float32Array( this.width * this.height * 2 );

		/** The covers image: four whole numbers a texel (GroundCover.pack()'s A, B, C, D), row by row. */
		this.covers = new Uint32Array( this.width * this.height * 4 );

		/** Every square's window, four floats each: x, y the first sample's place in the world's grid at its spacing; z the spacing (m); w 1 if it holds anything. */
		this.windows = new Float32Array( this.levels * 4 );
		for ( let level = 0; level < this.levels; level ++ ) {

			this.windows[ level * 4 + 2 ] = spacingOf( level );

		}

		/** The highest the ground stands anywhere in the widest square (m). */
		this.highest = 0;

		/** How many blocks the worker still has to make; whether every square holds something yet. */
		this.waiting = 0;
		this.whole = false;

		/** True when the worker has said that every square is where the camera last was said to be (and nothing has been asked of it since). */
		this.idle = false;

		/** Where the land was made round to begin with: null until the worker says. */
		this.start = null;

		this._arrived = [];
		this._sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
		this._around = null;
		this._moves = 0;

		/** Resolves with where the camera stands to begin with ({ x, y }) once the worker has its map. */
		this.ready = new Promise( resolve => {

			this._ready = resolve;

		} );

		const hear = message => this._hear( message );
		if ( typeof worker.addEventListener === 'function' ) {

			worker.addEventListener( 'message', event => hear( event.data ) );

		} else {

			worker.on( 'message', hear );

		}

		worker.postMessage( { type: 'init', ...init } );

	}

	_hear( message ) {

		if ( message.type === 'ready' ) {

			this.start = message.around;
			this._ready( message.around );

		} else if ( message.type === 'idle' ) {

			this.idle = message.move === this._moves;   // (not if it has been told of a later move since)

		} else if ( message.type === 'arrived' ) {

			// All of a message at once: its blocks into the images, and the windows that say they are there.
			const { places, heights, covers } = message;
			const width = this.width;
			for ( let n = 0; n < places.length / 3; n ++ ) {

				const level = places[ n * 3 ], placeX = places[ n * 3 + 1 ], placeZ = places[ n * 3 + 2 ];
				const x = level * Side + placeX * BlockSide, y = placeZ * BlockSide;
				const blockHeights = heights.subarray( n * BlockSamples * 2, ( n + 1 ) * BlockSamples * 2 );
				const blockCovers = covers.subarray( n * BlockSamples * 4, ( n + 1 ) * BlockSamples * 4 );
				for ( let row = 0; row < BlockSide; row ++ ) {

					const to = ( y + row ) * width + x;
					this.heights.set( blockHeights.subarray( row * BlockSide * 2, ( row + 1 ) * BlockSide * 2 ), to * 2 );
					this.covers.set( blockCovers.subarray( row * BlockSide * 4, ( row + 1 ) * BlockSide * 4 ), to * 4 );

				}

				this._arrived.push( { level, placeX, placeZ, x, y, heights: blockHeights, covers: blockCovers } );

			}

			this.windows.set( message.windows );
			this.highest = message.highest;
			this.waiting = message.waiting;
			this.whole = message.whole;
			if ( this._onArrived !== null ) {

				this._onArrived( this );

			}

		}

	}

	/**
	 * The blocks that have come in and not yet been handed over.
	 * Each: { level, placeX, placeZ, x, y, heights, covers } - x, y the texel its first sample goes to
	 * in both images; heights a Float32Array of 32 * 32 * 2, covers a Uint32Array of 32 * 32 * 4,
	 * row by row: what to give texSubImage2D for the 32 by 32 texels from ( x, y ).
	 */
	get arrivals() {

		return this._arrived;

	}

	/** Hands the blocks that have come in over, and forgets them: call once a frame and copy each to the GPU (or, having none of that, upload `heights` and `covers` whole whenever this gives any). */
	takeArrivals() {

		const arrived = this._arrived;
		this._arrived = [];
		return arrived;

	}

	/** What a square holds (see `windows`). */
	window( level, into = new Float32Array( 4 ), at = 0 ) {

		for ( let k = 0; k < 4; k ++ ) {

			into[ at + k ] = this.windows[ level * 4 + k ];

		}

		return into;

	}

	/**
	 * Follows the point: tells the worker where the camera is (if it has moved). The blocks that
	 * come into reach arrive later, a square at a time, whole.
	 * @param {{x: number, y: number}} around
	 */
	update( around ) {

		if ( this._around === null || this._around.x !== around.x || this._around.y !== around.y ) {

			this._around = { x: around.x, y: around.y };
			this.idle = false;
			this._worker.postMessage( { type: 'move', around: this._around, move: ++ this._moves } );

		}

	}

	/**
	 * The ground, the depth of water on it and what covers it at a spot, from the finest square that holds it
	 * (LandAround.TrySample: the ground and the depth drawn between the four samples round the spot, the cover the nearest's).
	 * @param {{x: number, y: number}} spot
	 * @param {{ ground: number, depth: number, cover: Uint32Array }} [into]
	 * @returns {boolean} False if no square holds the spot: the ground and depth are then the fallback map's (or 0).
	 */
	trySample( spot, into = this._sample ) {

		const spotX = f( spot.x ), spotY = f( spot.y );
		const windows = this.windows, heights = this.heights, covers = this.covers, width = this.width;
		for ( let level = 0; level < this.levels; level ++ ) {

			if ( windows[ level * 4 + 3 ] === 0 ) {

				continue;

			}

			const firstX = windows[ level * 4 ], firstZ = windows[ level * 4 + 1 ], spacing = windows[ level * 4 + 2 ];
			const u = f( f( spotX / spacing ) - firstX ), v = f( f( spotY / spacing ) - firstZ );
			if ( u < 0 || v < 0 || u >= Side - 1 || v >= Side - 1 ) {

				continue;

			}

			const i = Math.trunc( u ), j = Math.trunc( v );
			const fu = f( u - i ), fv = f( v - j );
			const x0 = level * Side + ( ( firstX + i ) & ( Side - 1 ) ), x1 = level * Side + ( ( firstX + i + 1 ) & ( Side - 1 ) );
			const z0 = ( ( firstZ + j ) & ( Side - 1 ) ) * width, z1 = ( ( firstZ + j + 1 ) & ( Side - 1 ) ) * width;
			for ( let k = 0; k < 2; k ++ ) {

				const a = heights[ ( x0 + z0 ) * 2 + k ], b = heights[ ( x1 + z0 ) * 2 + k ], c = heights[ ( x0 + z1 ) * 2 + k ], d = heights[ ( x1 + z1 ) * 2 + k ];
				const near = f( a + f( f( b - a ) * fu ) ), far = f( c + f( f( d - c ) * fu ) );
				const value = f( near + f( f( far - near ) * fv ) );
				if ( k === 0 ) into.ground = value; else into.depth = Math.max( value, 0 );   // (on a bank it is kept as less than nothing: LandAround)

			}

			const at = ( ( fu < 0.5 ? x0 : x1 ) + ( fv < 0.5 ? z0 : z1 ) ) * 4;
			into.cover[ 0 ] = covers[ at ]; into.cover[ 1 ] = covers[ at + 1 ]; into.cover[ 2 ] = covers[ at + 2 ]; into.cover[ 3 ] = covers[ at + 3 ];
			return true;

		}

		into.ground = 0; into.depth = 0; into.cover.fill( 0 );
		if ( this._fallback !== null ) {

			const point = this._fallback.at( spot );
			into.ground = point.height;
			into.depth = point.underWater ? f( point.water - point.height ) : 0;

		}

		return false;

	}

	/** One sample of a square, by its place ( i, j ) in the world's grid of samples at that square's spacing - if the square holds it. */
	trySampleAt( level, i, j, into = this._sample ) {

		const windows = this.windows;
		const u = i - windows[ level * 4 ], v = j - windows[ level * 4 + 1 ];
		if ( windows[ level * 4 + 3 ] === 0 || u < 0 || v < 0 || u >= Side || v >= Side ) {

			into.ground = 0; into.depth = 0; into.cover.fill( 0 );
			return false;

		}

		const at = ( j & ( Side - 1 ) ) * this.width + level * Side + ( i & ( Side - 1 ) );
		into.ground = this.heights[ at * 2 ]; into.depth = Math.max( this.heights[ at * 2 + 1 ], 0 );
		into.cover[ 0 ] = this.covers[ at * 4 ]; into.cover[ 1 ] = this.covers[ at * 4 + 1 ]; into.cover[ 2 ] = this.covers[ at * 4 + 2 ]; into.cover[ 3 ] = this.covers[ at * 4 + 3 ];
		return true;

	}

	/** The height of the ground itself at a spot (m), under any water. */
	groundAt( spot ) {

		this.trySample( spot, this._sample );
		return this._sample.ground;

	}

	/**
	 * The height to stand at (m): the ground, or in water deeper than one can wade, a little under
	 * its surface - swimming. What the camera walks on (the C#'s IGround.HeightAt).
	 */
	heightAt( spot ) {

		this.trySample( spot, this._sample );
		return f( this._sample.ground + Math.max( f( this._sample.depth - Wading ), 0 ) );

	}

	/** Stops the worker. */
	dispose() {

		this._worker.postMessage( { type: 'dispose' } );
		this._worker.terminate();

	}

}
