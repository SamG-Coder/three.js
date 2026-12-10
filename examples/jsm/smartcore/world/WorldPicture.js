// Port of SmartWorld/Maps/WorldPicture.cs. Floats are single precision throughout (see Noise.js).

import { clamp } from './Noise.js';
import { Biome } from './Biome.js';
import { WorldTile } from './WorldMap.js';
import { BiomeMap } from './BiomeMap.js';

const f = Math.fround;

/** Points along the side of the squares a picture is filled in (on every processor at once in the C#; here one after another: each point of a map stands on its own, so the order does not matter). */
const Strip = 64;

/** 1f / 2.2f, as the compiler works it out. */
const Gamma = f( 1 / f( 2.2 ) );

/**
 * System.Numerics' Lerp of one number: a * (1 - t) + b * t, the product a * (1 - t) not rounded
 * on its own before the sum (the published program runs on processors that multiply and add in
 * one step, and .NET's Lerp uses that where it can: MultiplyAddEstimate).
 */
function lerp( a, b, t ) {

	return f( f( a * f( 1 - t ) ) + f( b * t ) );

}

function shown( light ) {

	return Math.min( Math.max( Math.trunc( f( f( 255 * f( Math.pow( clamp( light, 0, 1 ), Gamma ) ) ) + 0.5 ) ), 0 ), 255 );

}

/** Puts a colour (linear) on a dot, over what is there, as strongly as told. */
function dot( rgba, at, r, g, b, strong ) {

	rgba[ at ] = Math.trunc( f( rgba[ at ] + f( ( shown( r ) - rgba[ at ] ) * strong ) ) );
	rgba[ at + 1 ] = Math.trunc( f( rgba[ at + 1 ] + f( ( shown( g ) - rgba[ at + 1 ] ) * strong ) ) );
	rgba[ at + 2 ] = Math.trunc( f( rgba[ at + 2 ] + f( ( shown( b ) - rgba[ at + 2 ] ) * strong ) ) );
	rgba[ at + 3 ] = 255;

}

/**
 * A picture of a piece of a world from straight above, as a map maker would draw it: each kind
 * of country in its colour, the relief shaded as if lit from the north-west, water over it. For
 * looking at what a seed gives without walking it.
 */
export const WorldPicture = {

	/**
	 * Draws a square of a world.
	 * @param {import('./WorldMap.js').WorldMap} map The world.
	 * @param {{x: number, y: number}} middle The middle of the square (x, z; m).
	 * @param {number} span The length of its side (m).
	 * @param {number} pixels The side of the picture, in dots.
	 * @returns {Uint8Array} The picture, row by row from the north, four bytes a dot: red, green, blue, 255.
	 */
	draw( map, middle, span, pixels ) {

		span = f( span );
		const middleX = f( middle.x ), middleY = f( middle.y );

		// (One point more all round than the picture has dots: the slope at a dot is read off its neighbours.)
		const tile = new WorldTile( pixels + 2 );
		tile.spacing = f( span / pixels );
		const spacing = tile.spacing;
		tile.origin.x = f( f( middleX - f( 0.5 * span ) ) - spacing );
		tile.origin.y = f( f( middleY - f( 0.5 * span ) ) - spacing );
		const rows = tile.across;
		const piece = new WorldTile( Strip );
		for ( let strip = 0; strip < Math.trunc( ( rows + Strip - 1 ) / Strip ); strip ++ ) {

			for ( let across = 0; across < rows; across += Strip ) {

				piece.spacing = spacing;
				piece.origin.x = tile.spotX( across );
				piece.origin.y = tile.spotY( strip * Strip );
				map.fill( piece );
				for ( let z = 0; z < Strip && strip * Strip + z < rows; z ++ ) {

					for ( let x = 0; x < Strip && across + x < rows; x ++ ) {

						const from = x + z * Strip, to = across + x + ( strip * Strip + z ) * rows;
						tile.height[ to ] = piece.height[ from ]; tile.water[ to ] = piece.water[ from ];
						tile.biome[ to ] = piece.biome[ from ]; tile.other[ to ] = piece.other[ from ]; tile.otherShare[ to ] = piece.otherShare[ from ];

					}

				}

			}

		}

		const rgba = new Uint8Array( pixels * pixels * 4 );
		// Vector3.Normalize(new Vector3(-0.6f, 0.62f, -0.5f))
		const sunX = f( - 0.6 ), sunY = f( 0.62 ), sunZ = - 0.5;
		const sunLength = f( Math.sqrt( f( f( f( sunX * sunX ) + f( sunY * sunY ) ) + f( sunZ * sunZ ) ) ) );
		const toSunX = f( sunX / sunLength ), toSunY = f( sunY / sunLength ), toSunZ = f( sunZ / sunLength );
		const steep = span > 3000 ? 3.5 : f( 1.6 );   // (relief is drawn stronger on a map of a wide country, as map makers do)
		const All = Biome.All, height = tile.height, waters = tile.water;
		const SeaLevel = f( 0.001 ), RiverShare = f( 0.92 );
		for ( let z = 0; z < pixels; z ++ ) {

			for ( let x = 0; x < pixels; x ++ ) {

				const at = ( x + 1 ) + ( z + 1 ) * rows;
				const east = f( height[ at + 1 ] - height[ at - 1 ] ), south = f( height[ at + rows ] - height[ at - rows ] );
				let normalX = f( - east * steep ), normalY = f( 2 * spacing ), normalZ = f( - south * steep );
				const length = f( Math.sqrt( f( f( f( normalX * normalX ) + f( normalY * normalY ) ) + f( normalZ * normalZ ) ) ) );
				normalX = f( normalX / length ); normalY = f( normalY / length ); normalZ = f( normalZ / length );
				const light = f( f( 0.35 ) + f( 0.75 * Math.max( f( f( f( normalX * toSunX ) + f( normalY * toSunY ) ) + f( normalZ * toSunZ ) ), 0 ) ) );
				const one = All[ tile.biome[ at ] ].colour, two = All[ tile.other[ at ] ].colour, share = f( tile.otherShare[ at ] / 254 );
				let r = f( lerp( one.x, two.x, share ) * light ), g = f( lerp( one.y, two.y, share ) * light ), b = f( lerp( one.z, two.z, share ) * light );
				if ( waters[ at ] > height[ at ] ) {

					const deep = f( waters[ at ] - height[ at ] );
					const sea = waters[ at ] <= SeaLevel && height[ at ] < 0;
					let waterR = Blue.x, waterG = Blue.y, waterB = Blue.z;
					if ( sea ) {

						const down = clamp( f( deep / 30 ), 0, 1 );
						waterR = lerp( Shallows.x, Depths.x, down ); waterG = lerp( Shallows.y, Depths.y, down ); waterB = lerp( Shallows.z, Depths.z, down );

					}

					const over = sea ? clamp( f( f( 0.55 ) + f( deep / 6 ) ), 0, 1 ) : RiverShare;
					r = lerp( r, waterR, over ); g = lerp( g, waterG, over ); b = lerp( b, waterB, over );

				}

				dot( rgba, ( x + z * pixels ) * 4, r, g, b, 1 );

			}

		}

		if ( map instanceof BiomeMap && spacing >= 6 ) {

			rivers( map, rgba, f( middleX - f( 0.5 * span ) ), f( middleY - f( 0.5 * span ) ), spacing, pixels );

		}

		return rgba;

	},

};

const Blue = { x: f( 0.10 ), y: f( 0.33 ), z: f( 0.62 ) };
const Shallows = { x: f( 0.10 ), y: f( 0.30 ), z: f( 0.42 ) }, Depths = { x: f( 0.02 ), y: f( 0.07 ), z: f( 0.20 ) };

/** On a map of a wide country a river is narrower than a dot of the picture: it is drawn in, from point to point of its way down. */
function rivers( map, rgba, cornerX, cornerY, spacing, pixels ) {

	const first = map.riverPointNear( { x: cornerX, y: cornerY } );
	const far = f( spacing * pixels );
	const last = map.riverPointNear( { x: f( cornerX + far ), y: f( cornerY + far ) } );
	for ( let j = first.j - 2; j <= last.j + 2; j ++ ) {

		for ( let i = first.i - 2; i <= last.i + 2; i ++ ) {

			const from = map.riverPoint( i, j );
			if ( from.halfWidth <= 0 || ! from.goesOn ) {

				continue;

			}

			const to = map.downhill( i, j );
			const there = map.riverPoint( to.i, to.j ).spot;
			const aX = f( f( from.spot.x - cornerX ) / spacing ), aY = f( f( from.spot.y - cornerY ) / spacing );
			const bX = f( f( there.x - cornerX ) / spacing ), bY = f( f( there.y - cornerY ) / spacing );
			const dX = f( aX - bX ), dY = f( aY - bY );
			const steps = Math.trunc( f( 2 * f( Math.sqrt( f( f( dX * dX ) + f( dY * dY ) ) ) ) ) ) + 1;
			const strong = f( 0.5 * clamp( f( 0.25 + f( from.halfWidth / 9 ) ), 0, f( 0.85 ) ) );
			for ( let n = 0; n <= steps; n ++ ) {

				const along = f( n / steps );
				const x = Math.trunc( lerp( aX, bX, along ) ) | 0, z = Math.trunc( lerp( aY, bY, along ) ) | 0;
				if ( x >= 0 && z >= 0 && x < pixels && z < pixels ) {

					dot( rgba, ( x + z * pixels ) * 4, Blue.x, Blue.y, Blue.z, strong );

				}

			}

		}

	}

}
