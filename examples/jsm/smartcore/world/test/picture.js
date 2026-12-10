// Draws a map as SmartCore.exe --map biomes --seed <n> --world-picture <png> does, and - given the
// original's picture - counts the dots that differ.
//
//   node picture.js --seed 7 --world-span 24000 [--east 0] [--south 0] [--out mine.png] [--against theirs.png] [--pixels 1200]

import { BiomeMap } from '../BiomeMap.js';
import { WorldPicture } from '../WorldPicture.js';
import { writePng, readPng } from './png.js';

const options = { seed: 1, 'world-span': 24000, east: 0, south: 0, pixels: 1200, out: null, against: null };
for ( let n = 2; n < process.argv.length; n += 2 ) options[ process.argv[ n ].replace( /^--/, '' ) ] = process.argv[ n + 1 ];

const pixels = Number( options.pixels ), span = Number( options[ 'world-span' ] );
const map = new BiomeMap( Number( options.seed ) );
const began = performance.now();
const rgba = WorldPicture.draw( map, { x: Number( options.east ), y: Number( options.south ) }, span, pixels );
console.log( `${ map.name }: ${ span / 1000 } km across at ${ ( span / pixels ).toFixed( 3 ) } m a dot, drawn in ${ ( ( performance.now() - began ) / 1000 ).toFixed( 2 ) } s` );
if ( options.out ) writePng( options.out, rgba, pixels, pixels );

if ( options.against ) {

	const theirs = readPng( options.against );
	if ( theirs.width !== pixels || theirs.height !== pixels ) throw new Error( `the other picture is ${ theirs.width } by ${ theirs.height }` );
	let differ = 0, most = 0, byOne = 0;
	const some = [];
	for ( let n = 0; n < pixels * pixels; n ++ ) {

		let off = 0;
		for ( let k = 0; k < 4; k ++ ) off = Math.max( off, Math.abs( rgba[ n * 4 + k ] - theirs.rgba[ n * 4 + k ] ) );
		if ( off > 0 ) {

			differ ++; most = Math.max( most, off ); if ( off === 1 ) byOne ++;
			if ( some.length < 8 ) some.push( `(${ n % pixels },${ Math.floor( n / pixels ) }) mine ${ Array.from( rgba.subarray( n * 4, n * 4 + 3 ) ) } theirs ${ Array.from( theirs.rgba.subarray( n * 4, n * 4 + 3 ) ) }` );

		}

	}

	console.log( `  against ${ options.against }: ${ differ } of ${ pixels * pixels } dots differ (${ byOne } by one step of a byte; the most by ${ most })` );
	for ( const line of some ) console.log( '    ' + line );

}
