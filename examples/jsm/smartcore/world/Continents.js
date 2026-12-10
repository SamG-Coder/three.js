// Port of SmartWorld/Generation/Continents.cs. Floats are single precision throughout (see Noise.js).

import { Noise, Tau, clamp } from './Noise.js';

const f = Math.fround;

/**
 * What the land is like at a spot before water has cut into it.
 * height: how high it stands above the sea (m); below it, if less than nothing.
 * inland: how far from the shore it lies: 0 at the shore, 1 from three kilometres inland; less than nothing out at sea.
 * mountains: how much of a mountain range it is part of, 0 to 1.
 */
export class Lift {

	constructor( height = 0, inland = 0, mountains = 0 ) {

		this.height = height;
		this.inland = inland;
		this.mountains = mountains;

	}

}

/** How far inland the coastal flats go (m), and the height they come to. */
const FlatsWidth = 240, FlatsHeight = 5;

/** How far inland the land has risen to its full height (m). */
const Risen = 3400;

/** How much of a mountain's height is the mass of its range; the rest is the crests that stand on it. */
export const MassShare = f( 0.55 );

/** Cells looked at to every side of a spot's own for the seas near it. */
const Round = 3;

/** Smaller seas about each large one: its bays and sounds, and the lagoons behind its shore. */
const Bays = 4;

/** Where two shores are within this of being equally near (m), the land between is rounded: no knife-edged divide, no needle of a cape. */
const Rounded = 520;

/** A cell is cut this many ways each way into pieces, each remembering which seas can be the nearest to anything in it. */
const Pieces = 8;

// A sea: everything within a distance of a line. Six floats: where the line is from (x, y), how
// it runs (x, y), its length squared, the distance (the C#'s Sea record: From, Along, LengthSquared, Radius).
const SeaFloats = 6;
const MostSeas = ( 2 * Round + 1 ) * ( 2 * Round + 1 ) * ( 1 + Bays );

/** Sea.Lying: writes a sea lying about a middle into a list of seas. */
function seaLying( seas, n, middleX, middleY, turned, half, radius ) {

	const length = f( 2 * half );
	const alongX = f( length * f( Math.cos( turned ) ) ), alongY = f( length * f( Math.sin( turned ) ) );
	const at = n * SeaFloats;
	seas[ at ] = f( middleX - f( 0.5 * alongX ) );
	seas[ at + 1 ] = f( middleY - f( 0.5 * alongY ) );
	seas[ at + 2 ] = alongX;
	seas[ at + 3 ] = alongY;
	seas[ at + 4 ] = Math.max( f( f( alongX * alongX ) + f( alongY * alongY ) ), f( 1e-6 ) );
	seas[ at + 5 ] = radius;

}

/** Sea.From_: how far a spot is from a sea's shore (m): less than nothing inside it. */
function seaFrom( seas, n, spotX, spotY ) {

	const at = n * SeaFloats;
	const alongX = seas[ at + 2 ], alongY = seas[ at + 3 ];
	const fromX = f( spotX - seas[ at ] ), fromY = f( spotY - seas[ at + 1 ] );
	const along = clamp( f( f( f( fromX * alongX ) + f( fromY * alongY ) ) / seas[ at + 4 ] ), 0, 1 );
	const dx = f( fromX - f( alongX * along ) ), dy = f( fromY - f( alongY * along ) );
	return f( f( Math.sqrt( f( f( dx * dx ) + f( dy * dy ) ) ) ) - seas[ at + 5 ] );

}

/**
 * What was last found out about the seas: those round the cell that was asked about, and of
 * those the few that can be nearest to anything in the piece of the cell that was asked about.
 * Asked again about the same piece, as it nearly always is, it need not look again.
 * (One to a thread in the C#; here one to each Continents, a worker being one thread.)
 */
class Near {

	constructor() {

		this.any = false;
		this.x = 0; this.z = 0; this.count = 0;
		this.pieceX = 0; this.pieceZ = 0; this.closeCount = 0;
		this.seas = new Float32Array( MostSeas * SeaFloats );
		this.close = new Float32Array( MostSeas * SeaFloats );
		this.away = new Float32Array( MostSeas );

	}

}

/**
 * The first layer of a world: where there is land and where sea, how high the land lies and
 * where its ranges of mountains run. All of it broad, because it is what the water is then
 * gathered on (Drainage): the shape that says which way is downhill.
 *
 * So it is made to have no hollows. The seas are laid down first - long rounded shapes, one to a
 * cell of a grid with smaller ones about its shore, run together where they overlap - and the
 * land is as high as it is far from the nearest of them. How far a spot is from the nearest of a
 * number of shapes is a thing with no bottom to it anywhere but at the shapes themselves: from
 * every spot on land there is a way that goes down and down to the sea. Rivers reach the sea
 * because the land was made so, not because anything went looking for a way.
 */
export class Continents {

	/**
	 * @param {number} seed A uint.
	 * @param {import('./WorldSettings.js').WorldSettings} settings
	 */
	constructor( seed, settings ) {

		this._seed = seed >>> 0;
		this._settings = settings;
		this._near = new Near();

		/** The furthest from a shore that is told apart (m): land further than that from any sea is all one to the world. */
		this._furthest = f( f( 1.1 ) * settings.continentSize );

	}

	_seasClose( spotX, spotY ) {

		const settings = this._settings, seed = this._seed;
		const size = settings.continentSize, piece = f( size / Pieces );
		const pieceX = Math.floor( f( spotX / piece ) ) | 0, pieceZ = Math.floor( f( spotY / piece ) ) | 0;
		const near = this._near;
		const same = near.any;
		if ( same && near.pieceX === pieceX && near.pieceZ === pieceZ ) {

			return near;

		}

		const cellX = pieceX >> 3, cellZ = pieceZ >> 3;   // (Pieces is 8)
		if ( ! same || near.x !== cellX || near.z !== cellZ ) {

			near.any = true; near.x = cellX; near.z = cellZ; near.count = 0;
			const seas = near.seas;
			for ( let z = cellZ - Round; z <= cellZ + Round; z ++ ) {

				for ( let x = cellX - Round; x <= cellX + Round; x ++ ) {

					if ( Noise.chance( x, z, seed ^ 0xA7 ) > settings.seaShare ) {

						continue;   // (a cell with no sea of its own: where the land is widest)

					}

					const middleX = f( f( x + Noise.chance( x, z, seed ^ 0xA8 ) ) * size ), middleY = f( f( z + Noise.chance( x, z, seed ^ 0xA9 ) ) * size );
					const half = f( size * f( f( 0.08 ) + f( f( 0.36 ) * Noise.chance( x, z, seed ^ 0xAB ) ) ) );
					const radius = f( size * f( f( 0.10 ) + f( f( 0.15 ) * Noise.chance( x, z, seed ^ 0xAC ) ) ) );
					const sea = near.count ++;
					seaLying( seas, sea, middleX, middleY, f( Tau * Noise.chance( x, z, seed ^ 0xAA ) ), half, radius );
					const fromX = seas[ sea * SeaFloats ], fromY = seas[ sea * SeaFloats + 1 ], alongX = seas[ sea * SeaFloats + 2 ], alongY = seas[ sea * SeaFloats + 3 ];
					for ( let bay = 0; bay < Bays; bay ++ ) {

						const own = seed ^ ( 0xAD0 + bay * 0x100 );
						const outward = f( Tau * Noise.chance( x, z, own ) );
						const along = Noise.chance( x, z, own + 1 | 0 );
						const out = f( radius * f( f( 0.55 ) + f( f( 0.8 ) * Noise.chance( x, z, own + 2 | 0 ) ) ) );
						const aboutX = f( f( fromX + f( alongX * along ) ) + f( out * f( Math.cos( outward ) ) ) );
						const aboutY = f( f( fromY + f( alongY * along ) ) + f( out * f( Math.sin( outward ) ) ) );
						seaLying( seas, near.count ++, aboutX, aboutY, f( Tau * Noise.chance( x, z, own + 3 | 0 ) ),
							f( f( size * f( 0.22 ) ) * Noise.chance( x, z, own + 4 | 0 ) ), f( size * f( f( 0.04 ) + f( f( 0.11 ) * Noise.chance( x, z, own + 5 | 0 ) ) ) ) );

					}

				}

			}

		}

		// Of those, the ones that can be either of the two nearest to any spot in this piece: a sea
		// is no nearer anywhere in the piece than at its middle less half the way across, and the two
		// nearest are no further than at the middle plus as much.
		const atX = f( f( pieceX + 0.5 ) * piece ), atY = f( f( pieceZ + 0.5 ) * piece );
		let least = this._furthest, next = least;
		for ( let n = 0; n < near.count; n ++ ) {

			const away = near.away[ n ] = seaFrom( near.seas, n, atX, atY );
			if ( away < least ) {

				next = least; least = away;

			} else if ( away < next ) {

				next = away;

			}

		}

		const within = f( next + f( Within * piece ) );
		near.pieceX = pieceX; near.pieceZ = pieceZ; near.closeCount = 0;
		for ( let n = 0; n < near.count; n ++ ) {

			if ( near.away[ n ] <= within ) {

				const to = near.closeCount ++ * SeaFloats, from = n * SeaFloats;
				for ( let k = 0; k < SeaFloats; k ++ ) {

					near.close[ to + k ] = near.seas[ from + k ];

				}

			}

		}

		return near;

	}

	/** How far a spot is from the shore (m): on land more than nothing, in the sea less. */
	_fromShore( spotX, spotY ) {

		const near = this._seasClose( spotX, spotY );
		let least = this._furthest, next = least;
		for ( let n = 0; n < near.closeCount; n ++ ) {

			const away = seaFrom( near.close, n, spotX, spotY );
			if ( away < least ) {

				next = least; least = away;

			} else if ( away < next ) {

				next = away;

			}

		}

		// The nearest shore - a little nearer where a second is about as near, which rounds the land between two seas.
		const both = f( Math.max( f( Rounded - f( next - least ) ), 0 ) / Rounded );
		return f( least - f( f( f( 0.25 * Rounded ) * both ) * both ) );

	}

	/**
	 * @param {number} spotX
	 * @param {number} spotY
	 * @param {Lift} [into] Written to and given back, if given.
	 * @returns {Lift}
	 */
	at( spotX, spotY, into = new Lift() ) {

		spotX = f( spotX ); spotY = f( spotY );
		const settings = this._settings, seed = this._seed;

		// The seas' shapes are bent, broadly and then more and more finely, so that no shore runs
		// straight or round - but hardly ever folded over, which would make hollows of its own.
		const size = settings.continentSize;
		const broad = f( f( 0.13 ) * size ), middling = f( f( 0.055 ) * size ), fine = f( f( 0.014 ) * size );
		const broadSize = f( f( 0.55 ) * size ), middlingSize = f( f( 0.22 ) * size ), fineSize = f( f( 0.07 ) * size );
		const bentX = f( f( f( spotX
			+ f( broad * Noise.layered( spotX, spotY, broadSize, 2, seed ^ 0xA1 ) ) )
			+ f( middling * Noise.layered( spotX, spotY, middlingSize, 2, seed ^ 0xA3 ) ) )
			+ f( fine * Noise.layered( spotX, spotY, fineSize, 2, seed ^ 0xAE ) ) );
		const bentY = f( f( f( spotY
			+ f( broad * Noise.layered( f( spotX + 9173 ), f( spotY - 2741 ), broadSize, 2, seed ^ 0xA2 ) ) )
			+ f( middling * Noise.layered( f( spotX - 3319 ), f( spotY + 7127 ), middlingSize, 2, seed ^ 0xA4 ) ) )
			+ f( fine * Noise.layered( f( spotX + 5519 ), f( spotY + 1877 ), fineSize, 2, seed ^ 0xAF ) ) );
		const away = this._fromShore( bentX, bentY );

		let height;
		if ( away < 0 ) {

			// The sea floor: shelving off the shore, then down to the deep.
			const shelf = Noise.smooth( 0, - 260, away ), deep = Noise.smooth( - 260, - 1500, away );
			height = f( f( - 7 * shelf ) - f( f( settings.seaDepth - 7 ) * deep ) );

		} else {

			// Flats along the coast, then rising inland - some lands higher than others - and always
			// a little more the further in, so that even the widest land has a way down.
			const flats = f( FlatsHeight * Noise.smooth( 0, FlatsWidth, away ) );
			const wide = f( f( 1.7 ) * size );
			const lies = f( f( 0.72 ) + f( f( 0.28 ) * Noise.at( f( spotX / wide ), f( spotY / wide ), seed ^ 0xA6 ) ) );
			height = f( f( flats + f( f( f( settings.uplandHeight - FlatsHeight ) * lies ) * Noise.smooth( f( 0.5 * FlatsWidth ), Risen, away ) ) ) + f( f( 0.008 ) * away ) );

		}

		// Where a range of mountains runs the whole land is lifted, broadly: the mass of the range.
		// Its crests and crags, like the hills of the lowlands, are not here: they are raised between
		// the valleys once the water has found its way (BiomeMap).
		const ranges = f( f( 1.9 ) * settings.rangeSize );
		const range = Noise.smooth( f( 0.42 ), f( 0.70 ), f( 0.5 + f( 0.5 * Noise.at( f( spotX / ranges ), f( spotY / ranges ), seed ^ 0xA5 ) ) ) );
		const mountains = f( Noise.smooth( 350, 2200, away ) * range );
		height = f( height + f( f( MassShare * settings.mountainHeight ) * mountains ) );

		into.height = height;
		into.inland = clamp( f( away / 3000 ), - 1, 1 );
		into.mountains = mountains;
		return into;

	}

}

/** 2f * 0.7072f, as the compiler works it out. */
const Within = f( 2 * f( 0.7072 ) );
