// The land round a point, made as the game makes it (LandAround), in Node:
//
//   node land.js [--seed 7] [--east <m> --south <m>] [--levels 15] [--dump out.txt]
//
// Finds a place to stand (BiomeMap.findLand near the origin, unless told where), makes the land
// round it - timing each square - checks samples against the map itself, walks on a little and
// lets the squares follow. --dump writes sums of everything the land holds, in the form the same
// run of the C# (see the report) writes them, for comparing the two bit for bit.

import fs from 'node:fs';
import { BiomeMap } from '../BiomeMap.js';
import { Biome } from '../Biome.js';
import { GroundCover } from '../GroundCover.js';
import { LandAround, Side, BlockSide, BlocksAcross, spacingOf } from '../LandAround.js';

const options = { seed: 7, east: null, south: null, levels: 15, dump: null };
for ( let n = 2; n < process.argv.length; n += 2 ) options[ process.argv[ n ].replace( /^--/, '' ) ] = process.argv[ n + 1 ];

const f = Math.fround;
const bitsOf = new Float32Array( 1 ), asWhole = new Uint32Array( bitsOf.buffer );
const bits = x => { bitsOf[ 0 ] = x; return asWhole[ 0 ]; };
const hex = x => ( x >>> 0 ).toString( 16 ).padStart( 8, '0' );
const lines = [];
const say = line => { lines.push( line ); };

/** Sums of all a square holds, sample by sample in the order of the world (FNV-1a over the whole numbers). */
function sums( land, level ) {

	const window = land.window( level ), sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
	let ground = 0x811C9DC5, depth = 0x811C9DC5, cover = 0x811C9DC5;
	for ( let j = window[ 1 ]; j < window[ 1 ] + Side; j ++ ) {

		for ( let i = window[ 0 ]; i < window[ 0 ] + Side; i ++ ) {

			if ( ! land.trySampleAt( level, i, j, sample ) ) throw new Error( 'a square does not hold its own sample' );
			ground = Math.imul( ground ^ bits( sample.ground ), 0x01000193 );
			depth = Math.imul( depth ^ bits( sample.depth ), 0x01000193 );
			for ( let k = 0; k < 4; k ++ ) cover = Math.imul( cover ^ sample.cover[ k ], 0x01000193 );

		}

	}

	return `level ${ level } window ${ window[ 0 ] } ${ window[ 1 ] } ground ${ hex( ground ) } depth ${ hex( depth ) } cover ${ hex( cover ) }`;

}

function report( land, around, title ) {

	say( title );
	for ( let level = 0; level < land.levels; level ++ ) say( sums( land, level ) );
	say( `highest ${ hex( bits( land.highest ) ) }` );
	for ( const [ east, south ] of [ [ 0, 0 ], [ 0.33, - 0.71 ], [ 3.1, 2.2 ], [ - 40.5, 17.25 ], [ 300, - 900 ], [ 5000, 7000 ], [ - 60000, 30000 ], [ 2e6, 0 ] ] ) {

		const spot = { x: f( around.x + f( east ) ), y: f( around.y + f( south ) ) }, sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
		const held = land.trySample( spot, sample );
		say( `at ${ hex( bits( spot.x ) ) } ${ hex( bits( spot.y ) ) } held ${ held ? 1 : 0 } ground ${ hex( bits( sample.ground ) ) } depth ${ hex( bits( sample.depth ) ) } cover ${ Array.from( sample.cover, hex ).join( ' ' ) } stand ${ hex( bits( land.heightAt( spot ) ) ) }` );

	}

}

const map = new BiomeMap( Number( options.seed ) ), levels = Number( options.levels );
let began = performance.now();
const start = options.east === null && options.south === null ? map.findLand( { x: 0, y: 0 } ) : { x: f( Number( options.east ?? 0 ) ), y: f( Number( options.south ?? 0 ) ) };
console.log( `${ map.name }: standing at ${ start.x } m east, ${ start.y } m south (found in ${ ( performance.now() - began ).toFixed( 0 ) } ms); the ground there is at ${ map.heightAt( start ).toFixed( 3 ) } m` );
say( `start ${ hex( bits( start.x ) ) } ${ hex( bits( start.y ) ) }` );

// ---- The first fill, a square at a time (the squares come in as update() finds them whole) ----
began = performance.now();
const slow = new LandAround( map, start, levels, false );
const took = new Array( levels ).fill( 0 );
for ( let level = levels - 1; level >= 0; level -- ) {

	const from = performance.now();
	for ( let n = 0; n < BlocksAcross * BlocksAcross; n ++ ) slow.work( 0 );   // (one block at a time: the widest square's are first in the queue)
	took[ level ] = performance.now() - from;

}

let updates = 0;
while ( slow.behind ) { slow.update( start ); updates ++; }
console.log( `The land made a block at a time: ${ ( ( performance.now() - began ) / 1000 ).toFixed( 2 ) } s for ${ levels * BlocksAcross * BlocksAcross } blocks (${ levels * Side * Side } samples); taken in over ${ updates } updates` );
for ( let level = 0; level < levels; level ++ ) {

	console.log( `  square ${ String( level ).padStart( 2 ) }: a sample every ${ spacingOf( level ).toFixed( 2 ).padStart( 7 ) } m, ${ ( Side * spacingOf( level ) ).toFixed( 1 ).padStart( 9 ) } m across: ${ took[ level ].toFixed( 0 ).padStart( 5 ) } ms` );

}

// ---- All at once, as the C# does ----
began = performance.now();
const land = new LandAround( map, start, levels );
console.log( `The land made all at once (new LandAround): ${ ( ( performance.now() - began ) / 1000 ).toFixed( 2 ) } s; ${ land.arrivals.length } blocks arrived; highest ${ land.highest.toFixed( 2 ) } m; river points known ${ map.riverPointsKnown }` );
for ( let level = 0; level < levels; level ++ ) {

	if ( sums( land, level ) !== sums( slow, level ) ) throw new Error( `square ${ level } differs between the two ways of making it` );

}

console.log( 'Both ways hold the same land, to the bit.' );
report( land, start, 'first' );

// ---- Against the map itself ----
const sample = { ground: 0, depth: 0, cover: new Uint32Array( 4 ) };
console.log( 'Samples against BiomeMap.at at the same spot (a filled square is drawn through points 8 m or 32 m apart, so near to but not exactly the map at the spot):' );
for ( let level = 0; level < levels; level ++ ) {

	const window = land.window( level ), spacing = spacingOf( level );
	let most = 0, sum = 0, count = 0;
	for ( let j = window[ 1 ] + 5; j < window[ 1 ] + Side; j += 37 ) {

		for ( let i = window[ 0 ] + 3; i < window[ 0 ] + Side; i += 41 ) {

			land.trySampleAt( level, i, j, sample );
			const point = map.at( { x: f( i * spacing ), y: f( j * spacing ) } );
			const off = Math.abs( sample.ground - point.height );
			most = Math.max( most, off ); sum += off; count ++;

		}

	}

	const i = window[ 0 ] + Side / 2, j = window[ 1 ] + Side / 2;
	land.trySampleAt( level, i, j, sample );
	const point = map.at( { x: f( i * spacing ), y: f( j * spacing ) } ), cover = GroundCover.unpack( sample.cover );
	console.log( `  square ${ String( level ).padStart( 2 ) }: ${ count } samples, out by ${ ( sum / count * 1000 ).toFixed( 2 ) } mm on average, ${ ( most * 1000 ).toFixed( 1 ) } mm at most; `
		+ `its middle: ground ${ sample.ground.toFixed( 3 ) } m (map ${ point.height.toFixed( 3 ) }), water ${ sample.depth.toFixed( 2 ) } m deep, ${ point.biomes.main.name }`
		+ `${ point.biomes.otherShare > 0 ? ' / ' + point.biomes.other.name : '' }, grass ${ cover.grassCover }/255 living ${ cover.grassLiving }, thatch ${ cover.thatch }, soil ${ cover.soilMain }+${ cover.soilOther }` );

}

console.log( `Standing height at the start (heightAt): ${ land.heightAt( start ).toFixed( 3 ) } m; 1000 heightAt calls: ${ ( () => { const t = performance.now(); let s = 0; for ( let n = 0; n < 1000; n ++ ) s += land.heightAt( { x: start.x + n * 0.01, y: start.y } ); return ( performance.now() - t ).toFixed( 2 ); } )() } ms` );

// ---- Walking on: the squares follow, each only once all its new blocks are made ----
const on = { x: f( start.x + f( 3.3 ) ), y: f( start.y - f( 1.7 ) ) };
began = performance.now();
land.update( on );
const asked = land.waiting;
let rounds = 0, arrived = 0, halfMoved = 0;
while ( land.behind ) {

	land.work( 2 );
	const before = land.windows();
	land.update( on );
	arrived += land.arrivals.length;
	rounds ++;

	// (A square that moved must have got every block it lacked at once.)
	const after = land.windows();
	for ( let level = 0; level < levels; level ++ ) {

		const moved = before[ level * 4 ] !== after[ level * 4 ] || before[ level * 4 + 1 ] !== after[ level * 4 + 1 ];
		const blocks = land.arrivals.filter( block => block.level === level ).length;
		if ( moved !== ( blocks > 0 ) ) halfMoved ++;

	}

}

console.log( `Walked 3.3 m east, 1.7 m north: ${ asked } blocks asked for, ${ arrived } arrived over ${ rounds } rounds of 2 ms work, in ${ ( performance.now() - began ).toFixed( 0 ) } ms; squares moved without their blocks or blocks without their square: ${ halfMoved }` );
const fresh = new LandAround( map, on, levels );
for ( let level = 0; level < levels; level ++ ) {

	if ( sums( land, level ) !== sums( fresh, level ) ) throw new Error( `after walking, square ${ level } is not what it would be made afresh` );

}

console.log( 'After walking the land is what it would be if made afresh there, to the bit.' );
report( land, on, 'walked' );

// ---- Far: a jump, everything new ----
const far = { x: f( start.x + 20000 ), y: f( start.y + 5000 ) };
began = performance.now();
land.update( far );
while ( land.behind ) { land.work( 50 ); land.update( far ); }
console.log( `Jumped 20 km east, 5 km south: the land followed in ${ ( ( performance.now() - began ) / 1000 ).toFixed( 2 ) } s` );
report( land, far, 'jumped' );

if ( options.dump ) fs.writeFileSync( options.dump, lines.join( '\n' ) + '\n' );
