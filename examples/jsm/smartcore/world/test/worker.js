// The land made in a worker, as a page would have it made (LandAroundWorker.js + LandAroundClient.js),
// here with node:worker_threads:
//
//   node worker.js [--seed 7]
//
// Waits for the first fill, checks the copy this thread keeps against a LandAround made here,
// walks on and checks that every message brought whole squares.

import { Worker } from 'node:worker_threads';
import { BiomeMap } from '../BiomeMap.js';
import { LandAround, Side, BlockSide, BlocksAcross } from '../LandAround.js';
import { LandAroundClient } from '../LandAroundClient.js';

const options = { seed: 7 };
for ( let n = 2; n < process.argv.length; n += 2 ) options[ process.argv[ n ].replace( /^--/, '' ) ] = process.argv[ n + 1 ];
const seed = Number( options.seed );

const began = performance.now();
const since = () => ( ( performance.now() - began ) / 1000 ).toFixed( 2 ) + ' s';
let messages = 0, broken = 0, firstWhole = null;
const worker = new Worker( new URL( '../LandAroundWorker.js', import.meta.url ) );
const client = new LandAroundClient( worker, {
	seed, fallback: new BiomeMap( seed ),
	onArrived( land ) {

		messages ++;

		if ( firstWhole === null && land.whole ) firstWhole = since();

	},
} );

const start = await client.ready;
console.log( `ready after ${ since() }: standing at ${ start.x }, ${ start.y }; images ${ client.width } by ${ client.height } texels` );

const settle = () => new Promise( resolve => {

	const look = () => ( client.idle ? resolve() : setTimeout( look, 5 ) );
	look();

} );

function check( around, title ) {

	// What this thread holds against the land made here, all at once, round the same spot.
	const map = new BiomeMap( seed ), land = new LandAround( map, around );
	const mine = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) }, theirs = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
	let differ = 0, samples = 0;
	for ( let level = 0; level < land.levels; level ++ ) {

		const a = land.window( level ), b = client.window( level );
		if ( a.join() !== b.join() ) { differ ++; console.log( `  square ${ level }: window ${ b.join() } here, ${ a.join() } made afresh` ); continue; }
		for ( let j = a[ 1 ]; j < a[ 1 ] + Side; j ++ ) {

			for ( let i = a[ 0 ]; i < a[ 0 ] + Side; i ++ ) {

				land.trySampleAt( level, i, j, theirs ); client.trySampleAt( level, i, j, mine ); samples ++;
				if ( ! Object.is( mine.ground, theirs.ground ) || mine.depth !== theirs.depth || mine.cover.join() !== theirs.cover.join() ) differ ++;

			}

		}

	}

	let walked = 0;
	for ( let n = 0; n < 2000; n ++ ) {

		const spot = { x: around.x + Math.sin( n ) * n * 0.9, y: around.y + Math.cos( n * 1.7 ) * n * 1.3 };
		if ( ! Object.is( client.heightAt( spot ), land.heightAt( spot ) ) ) walked ++;

	}

	console.log( `${ title }: ${ samples } samples compared with a land made afresh on this thread, ${ differ } differ; of 2000 heights to stand at (heightAt), ${ walked } differ; highest ${ client.highest.toFixed( 2 ) } m` );
	return differ + walked;

}

await settle();
const blocks = client.takeArrivals();
console.log( `first fill whole after ${ firstWhole } (${ messages } messages, ${ blocks.length } blocks; ${ 15 * BlocksAcross * BlocksAcross } expected)` );
const first = blocks[ 0 ];
console.log( `  a block as it arrives: level ${ first.level }, to texel (${ first.x }, ${ first.y }), heights ${ first.heights.constructor.name }[${ first.heights.length }], covers ${ first.covers.constructor.name }[${ first.covers.length }] (${ BlockSide } by ${ BlockSide } texels)` );
let wrong = check( start, 'first fill' );

// Walking: 40 m/s for two seconds, a move every 16 ms.
const from = performance.now();
let at = start;
messages = 0;
await new Promise( resolve => {

	const frame = () => {

		const t = ( performance.now() - from ) / 1000;
		at = { x: Math.fround( start.x + 40 * Math.min( t, 2 ) ), y: Math.fround( start.y + 13 * Math.min( t, 2 ) ) };
		client.update( at );
		if ( t < 2 ) setTimeout( frame, 16 ); else resolve();

	};

	frame();

} );
await settle();
console.log( `walked 80 m east and 26 m south in 2 s: ${ messages } messages, ${ client.takeArrivals().length } blocks` );
wrong += check( at, 'after walking' );

client.dispose();
console.log( wrong === 0 ? 'The worker\'s land is the land, to the bit.' : `WRONG: ${ wrong }` );
process.exit( wrong === 0 ? 0 : 1 );
