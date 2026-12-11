// The land round the camera, made in a Web Worker: the map and the LandAround (LandAround.js) live
// here, and what the C# did on background threads is done in slices of time between which the
// worker hears where the camera has got to. (Not in the C#: there LandAround has threads of its own.)
//
//   const worker = new Worker( new URL( './LandAroundWorker.js', import.meta.url ), { type: 'module' } );
//
// and LandAroundClient.js talks to it. It also runs as a node:worker_threads Worker.
//
// To the worker:
//   { type: 'init', map: 'biomes' | 'flat' | 'meadow', seed, settings, around: { x, y } | null, near: { x, y }, levels, fillNow, slice }
//       seed      the number the land is made from (BiomeMap); settings: what differs from WorldSettings' defaults
//       around    where the camera stands (x east, y south; m). null: a good place to stand near `near`
//                 (BiomeMap.findLand, as the game starts when not told where)
//       levels    how many squares (15)
//       fillNow   true: all the land is made before anything is posted, as the C# does (some seconds
//                 of silence); false (the default): the squares are posted as they are ready, widest first
//       slice     how long (ms) blocks are made for before the worker listens again (8)
//       workers   how many more workers make the blocks (0: this one makes them itself, in slices). Each has the map
//                 for itself; this one then only keeps the land. (Not under Node.)
//   { type: 'move', around: { x, y }, move }     the camera is here now (send it as often as it moves); move: a
//       number of the sender's own, sent back in 'arrived' and 'idle' (the last one heard)
//   { type: 'dispose' }
//
// From the worker:
//   { type: 'ready', around: { x, y }, levels, side, blockSide, name }
//   { type: 'arrived', places, heights, covers, windows, highest, waiting, whole }
//       places, heights, covers   the blocks that came in, as writeArrivals() lays them out (LandAround.js)
//       windows   Float32Array, four a square: LandAround.window( level ) of every square, as it is
//                 from this message on. All the blocks of one message and its windows belong together:
//                 take them in whole between two frames, and nothing is drawn half old and half new.
//       highest   the highest the ground stands in the widest square (m)
//       waiting   how many blocks still wait to be made; whole: true once every square holds something
//   (the buffers of the four arrays are transferred, not copied)
//   { type: 'idle', move }     every square is where the camera last was said to be: the land has caught up

import { BiomeMap } from './BiomeMap.js';
import { FlatMap } from './WorldMap.js';
import { MeadowMap } from './MeadowMap.js';
import { LandAround, DefaultLevels, Side, BlockSide, writeArrivals } from './LandAround.js';

let post = null;
let land = null;
let around = { x: 0, y: 0 };
let slice = 8;
let asked = false;
let ticker = null;
let helpers = [];   // the pool: workers that make blocks for this one, each { worker, job } - job the block it is making, or null
let helper = false; // true if this worker is one of a pool: it makes the blocks it is asked for, and nothing else
let heard = 0;   // the number of the last move heard: sent back, so that the other side knows what an answer answers

/** The map an 'init' message asks for. */
function makeMap( message ) {

	if ( message.map === 'flat' ) return new FlatMap();
	if ( message.map === 'meadow' ) return new MeadowMap( message.seed ?? 1 );   // (not in the original)
	return new BiomeMap( message.seed ?? 1, message.settings ?? null );

}

function ask() {

	if ( ! asked && land !== null ) {

		asked = true;
		if ( typeof setImmediate === 'function' ) {

			setImmediate( step );   // (Node: after whatever messages have come in)

		} else {

			ticker.port1.postMessage( 0 );   // (a turn of its own, after any message already waiting; not a timer: those are held back some milliseconds)

		}

	}

}

function arrived() {

	const arrivals = land.arrivals;
	if ( arrivals.length === 0 ) {

		return;

	}

	const { places, heights, covers } = writeArrivals( arrivals );
	const windows = land.windows();
	post( { type: 'arrived', places, heights, covers, windows, highest: land.highest, waiting: land.waiting + making(), whole: land.whole, move: heard },
		[ places.buffer, heights.buffer, covers.buffer, windows.buffer ] );

}

/** How many blocks the pool is making now. */
function making() {

	let count = 0;
	for ( const one of helpers ) {

		count += one.job !== null ? 1 : 0;

	}

	return count;

}

/** Hands the blocks that wait to the workers of the pool that have nothing to do. */
function dispatch() {

	for ( const one of helpers ) {

		if ( one.job !== null ) {

			continue;

		}

		const job = land.nextJob();
		if ( job === null ) {

			break;

		}

		one.job = job;
		one.worker.postMessage( { type: 'make', level: job.level, x: job.x, z: job.z } );

	}

}

/** Starts the pool: so many workers like this one, each with the map, that make blocks as they are asked. */
function startPool( count, init ) {

	for ( let n = 0; n < count; n ++ ) {

		const one = { worker: new Worker( import.meta.url, { type: 'module' } ), job: null };
		one.worker.onmessage = event => {

			if ( land === null || one.job === null ) {

				return;

			}

			land.finish( one.job, event.data );
			one.job = null;
			ask();

		};
		one.worker.postMessage( { type: 'init', helper: true, map: init.map, seed: init.seed, settings: init.settings, levels: init.levels } );
		helpers.push( one );

	}

}

function step() {

	asked = false;
	if ( land === null ) {

		return;

	}

	land.update( around );
	arrived();
	if ( helpers.length > 0 ) {

		// The pool makes the blocks; this worker only keeps the land, and is turned to again when one comes back.
		dispatch();
		if ( land.behind && making() === 0 ) {

			ask();   // (a square too large to take in at once: more of it at the next turn)

		}

		if ( ! land.behind ) {

			post( { type: 'idle', move: heard } );

		}

		return;

	}

	land.work( slice );
	if ( land.behind ) {

		ask();

	} else {

		post( { type: 'idle', move: heard } );   // every square is where the camera is: nothing more comes until it moves

	}

}

function hear( message ) {

	if ( message.type === 'init' && message.helper === true ) {

		// One of a pool: the map, and a land only to make blocks with.
		helper = true;
		const map = makeMap( message );
		land = new LandAround( map, { x: 0, y: 0 }, 1, false );

	} else if ( message.type === 'make' ) {

		const block = land.makeBlock( message.level, message.x, message.z );
		post( block, [ block.ground.buffer, block.depth.buffer, block.cover.buffer ] );

	} else if ( message.type === 'init' ) {

		const map = makeMap( message );
		around = message.around ?? ( typeof map.findLand === 'function' ? map.findLand( message.near ?? { x: 0, y: 0 } ) : ( message.near ?? { x: 0, y: 0 } ) );
		around = { x: Math.fround( around.x ), y: Math.fround( around.y ) };
		slice = message.slice ?? 8;
		const levels = message.levels ?? DefaultLevels;
		post( { type: 'ready', around, levels, side: Side, blockSide: BlockSide, name: map.name } );
		if ( typeof setImmediate !== 'function' ) {

			ticker = new MessageChannel();
			ticker.port2.onmessage = step;

		}

		land = new LandAround( map, around, levels, message.fillNow === true );

		// A pool of workers to make the blocks, where there can be one (not under Node) and it is asked for.
		const pool = Math.min( message.workers ?? 0, 16 );
		if ( pool > 0 && typeof Worker === 'function' && message.fillNow !== true ) {

			startPool( pool, message );

		}

		arrived();   // (everything, if it was all made at once)
		ask();

	} else if ( message.type === 'move' ) {

		around = message.around;
		heard = message.move ?? heard;
		ask();

	} else if ( message.type === 'dispose' ) {

		if ( land !== null ) {

			land.dispose();
			land = null;

		}

		for ( const one of helpers ) {

			one.worker.terminate();

		}

		helpers = [];

		if ( ticker !== null ) {

			ticker.port1.close();
			ticker.port2.close();
			ticker = null;

		}

	}

}

if ( typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope ) {

	post = ( message, transfer ) => globalThis.postMessage( message, transfer ?? [] );
	globalThis.onmessage = event => hear( event.data );

} else {

	// Node: a worker_threads Worker.
	import( 'node:worker_threads' ).then( ( { parentPort } ) => {

		post = ( message, transfer ) => parentPort.postMessage( message, transfer ?? [] );
		parentPort.on( 'message', hear );

	} );

}
