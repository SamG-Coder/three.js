// Port of SmartWorld/Generation/Drainage.cs. Floats are single precision throughout (see Noise.js).

import { Noise, FloatMax, clamp } from './Noise.js';

const f = Math.fround;

/**
 * Stretches of water's way down: each a piece of a valley, or the pool at the bottom of a hollow
 * (the C#'s List<Reach>). Ten floats a stretch:
 *   0, 1  From: where it begins (x, z); for a pool, its middle.
 *   2, 3  To: where it ends, downhill; for a pool, the same.
 *   4     BedFrom: height of its bed where it begins (m).
 *   5     BedTo: ... and where it ends: never higher.
 *   6     WidthFrom: half the width of its water where it begins (m); 0 for a valley that runs dry.
 *   7     WidthTo: ... and where it ends.
 *   8     Side: how far to either side the valley it has cut goes (m).
 *   9     Pool: half the width of the pool, if it is one; otherwise 0.
 */
export class Reaches {

	constructor() {

		this.count = 0;
		this.data = new Float32Array( 64 * Reaches.Floats );

	}

	clear() {

		this.count = 0;

	}

	add( fromX, fromY, toX, toY, bedFrom, bedTo, widthFrom, widthTo, side, pool ) {

		let data = this.data;
		const at = this.count ++ * Reaches.Floats;
		if ( at + Reaches.Floats > data.length ) {

			const grown = new Float32Array( data.length * 2 );
			grown.set( data );
			data = this.data = grown;

		}

		data[ at ] = fromX; data[ at + 1 ] = fromY; data[ at + 2 ] = toX; data[ at + 3 ] = toY;
		data[ at + 4 ] = bedFrom; data[ at + 5 ] = bedTo; data[ at + 6 ] = widthFrom; data[ at + 7 ] = widthTo;
		data[ at + 8 ] = side; data[ at + 9 ] = pool;

	}

}

Reaches.Floats = 10;

/** How far from the middle of its cell a point may lie, as a share of the spacing: little enough that the lines between neighbours cannot cross. */
const Scatter = f( 0.24 );

/** A valley's way from point to point is bent this far to either side, as a share of its length: nothing runs straight. */
const Winding = f( 0.17 ), WindingTwice = f( Winding * 2 );

/** A drop from point to point (m) that counts for as much, in choosing a way down, as the whole difference between low-lying land and high. */
const SteepEnough = 14;

/** The furthest the valleys are pulled about from where they are drawn (m). */
const Pulled = 12;

/** How nearly as near two valleys have to be (m) for the ground between to be rounded off. */
const RidgeRounded = 80;

/** How far a stretch's surface has fallen away (m) at the end of its reach to the side: see where the valleys are cut. */
const SurfaceFalls = f( 0.6 );

/** One of the points water is gathered at. What it is worked out to be never changes. */
class Node {

	constructor( i, j, x, y, lift, lie ) {

		this.i = i; this.j = j;
		this.x = x; this.y = y;   // Spot
		this.lift = lift;
		this.lie = lie;           // how the land lies there (lieAt): low where valleys run together
		this.to = null;           // where its water goes; itself, if nowhere (the sea, or the bottom of a hollow)
		this.sizes = null;        // how long the longest way down to it is, looking so many points upstream: 0 where not yet worked out

	}

}

/** What the water has made of the ground at a spot (Drainage.Carved). */
export class Carved {

	constructor() {

		/** The ground's height with the valleys cut into it (m). */
		this.height = 0;
		/** The height of the water's surface there, if the spot is in a river or a pool; otherwise negative infinity. */
		this.water = - Infinity;
		/** (Not in the original.) The height of the surface of the water beside the spot, on its bank as well as in its bed: otherwise negative infinity. */
		this.level = - Infinity;
		/** How much of a valley floor the spot is: 1 in a bed and on its banks, 0 out of every valley's reach. */
		this.valley = 0;
		/** How near water the spot is: 1 at a river's or a pool's edge, 0 from as far off as the water reaches into its banks. */
		this.wet = 0;
		/** How far the nearest valley's line is (m), of those gathered: what the ridges between valleys are raised by. */
		this.away = 0;

	}

}

/** What becomes of the water at a point (Drainage.End). */
export const End = Object.freeze( {
	/** It goes on to a lower point. */
	GoesOn: 0,
	/** The point is under the sea. */
	Sea: 1,
	/** It stands: the point is the bottom of a hollow. */
	Lake: 2,
} );

/**
 * The second layer: where water runs. Rivers here are not painted on afterwards, and nothing is
 * simulated: the land is covered with points, one to a cell of a honeycomb, and each point sends
 * its water to one of the six round it that lie lower (Continents says how high each lies) - by
 * choice the one towards low-lying land. That one rule gives a network with the two things rivers
 * must have:
 *  - It is connected. Every point's water goes on to a lower point, and from there to a lower
 *    one, until it reaches the sea - or, where the land does have a hollow, the bottom of it,
 *    where it stands as a lake. Streams join and never part; none ends in the middle of a slope;
 *    no two cross, because the lines between neighbours of a honeycomb never do.
 *  - It runs downhill all the way. A bed is as high as its points, and each point is lower than
 *    the one before it.
 * A valley is a river once enough valleys have run together to fill it: its size at a point is
 * how long the longest way down to that point is, counted up to a limit - which any piece of the
 * world can work out for itself by looking a fixed distance upstream. So a river is the same
 * river whichever piece of the world asks, and in whatever order.
 */
export class Drainage {

	/**
	 * @param {number} seed A uint.
	 * @param {import('./WorldSettings.js').WorldSettings} settings
	 * @param {(x: number, y: number) => number} liftAt How high the land lies at a spot (Continents.at(...).height).
	 */
	constructor( seed, settings, liftAt ) {

		this._seed = seed >>> 0;
		this._settings = settings;
		this._liftAt = liftAt;
		this._spacing = settings.valleySpacing;
		this._rows = f( settings.valleySpacing * f( 0.8660254 ) );

		/** The points worked out so far, by i * 2^32 + (uint) j (whole as long as i is within two million or so: 600 000 km). */
		this._nodes = new Map();

		/** How far to either side of its line a valley can reach at most (m): what anyone gathering the valleys near a place has to allow for. */
		this.widestReach = f( f( 0.42 ) * this._spacing );

		this._way = new Float32Array( 10 );
		this._drawn = { x: 0, y: 0 };

	}

	_nodeAt( i, j ) {

		const key = i * 4294967296 + ( j >>> 0 );
		let node = this._nodes.get( key );
		if ( node === undefined ) {

			const seed = this._seed, spacing = this._spacing;
			const middleX = f( f( i + f( 0.5 * ( j & 1 ) ) ) * spacing ), middleY = f( j * this._rows );
			const scatter = f( f( spacing * Scatter ) * 2 );
			const x = f( middleX + f( scatter * f( Noise.chance( i, j, seed ^ 0xB1 ) - 0.5 ) ) );
			const y = f( middleY + f( scatter * f( Noise.chance( i, j, seed ^ 0xB2 ) - 0.5 ) ) );
			node = new Node( i, j, x, y, f( this._liftAt( x, y ) ), this.lieAt( x, y ) );
			this._nodes.set( key, node );

		}

		return node;

	}

	/** The six points round a point. */
	_neighbour( node, which ) {

		const shift = node.j & 1;   // (the rows of a honeycomb are set off from one another by half a cell)
		switch ( which ) {

			case 0: return this._nodeAt( node.i + 1, node.j );
			case 1: return this._nodeAt( node.i - 1, node.j );
			case 2: return this._nodeAt( node.i + shift, node.j + 1 );
			case 3: return this._nodeAt( node.i + shift - 1, node.j + 1 );
			case 4: return this._nodeAt( node.i + shift, node.j - 1 );
			default: return this._nodeAt( node.i + shift - 1, node.j - 1 );

		}

	}

	/**
	 * How the land lies at a spot, about -1 to 1, a swell to every few valleys: low where valleys
	 * run together, high where the hills between them stand. (Whoever raises the hills asks the same.)
	 */
	lieAt( x, y ) {

		return Noise.layered( x, y, f( f( 4.2 ) * this._spacing ), 2, this._seed ^ 0xB7 );

	}

	/**
	 * Where a point's water goes: to one of the six round it that lie lower - never to one that does
	 * not, which is all that connects the rivers and keeps them running downhill. Among those it
	 * takes the way that leads towards low-lying land, the more surely the gentler the ground (on a
	 * steep slope water goes straight down; on a plain it wanders, and finds other water). At the
	 * shore it goes into the sea. With none lower, the point is the bottom of a hollow, and keeps its water.
	 */
	_downhill( node ) {

		if ( node.to !== null ) {

			return node.to;

		}

		let chosen = node;
		if ( node.lift > - 1.5 ) {   // (what is well under the sea sends its water nowhere)

			let best = FloatMax;
			for ( let which = 0; which < 6; which ++ ) {

				const other = this._neighbour( node, which );
				if ( other.lift >= f( node.lift - f( 0.01 ) ) ) {

					continue;

				}

				const drop = f( node.lift - other.lift );
				const worth = other.lift < 0 && node.lift >= 0
					? f( - 100 - drop )
					: f( f( other.lie + f( f( 0.45 ) * Noise.chance( node.i * 6 + which, node.j, this._seed ^ 0xB8 ) ) ) - f( drop / SteepEnough ) );
				if ( worth < best ) {

					best = worth; chosen = other;

				}

			}

		}

		node.to = chosen;
		return chosen;

	}

	/**
	 * The valleys are not cut into the land as they are drawn - straight from bend to bend - but
	 * pulled about a little, broadly and finely: no bank runs straight, no stretch of river is
	 * quite like the next. This is where a spot on the ground lies on the drawing.
	 * The answer is one object used over again.
	 */
	onTheDrawing( x, y ) {

		const broad = Noise.withSlope( f( x / 90 ), f( y / 90 ), this._seed ^ 0xC1 );
		const broadY = broad.y, broadZ = broad.z;
		const fine = Noise.withSlope( f( x / 24 ), f( y / 24 ), this._seed ^ 0xC2 );
		const pullX = f( f( Broadly * broadY ) + f( Finely * fine.y ) ), pullY = f( f( Broadly * broadZ ) + f( Finely * fine.z ) );
		const far = f( Math.sqrt( f( f( pullX * pullX ) + f( pullY * pullY ) ) ) );
		const drawn = this._drawn;
		if ( far > Pulled ) {

			const less = f( Pulled / far );
			drawn.x = f( x + f( pullX * less ) );
			drawn.y = f( y + f( pullY * less ) );

		} else {

			drawn.x = f( x + pullX );
			drawn.y = f( y + pullY );

		}

		return drawn;

	}

	/** The other way: where on the ground a spot of the drawing lies. */
	_onTheGround( drawnX, drawnY ) {

		let x = drawnX, y = drawnY;
		for ( let n = 0; n < 12; n ++ ) {

			const there = this.onTheDrawing( x, y );
			x = f( x + f( drawnX - there.x ) );
			y = f( y + f( drawnY - there.y ) );

		}

		return { x, y };

	}

	/** How long the longest way down to a point is, in points, looking no further upstream than `far`: 1 for a point nothing drains to. */
	_size( node, far = this._settings.riverFull - 1 ) {

		const sizes = node.sizes ??= new Int8Array( this._settings.riverFull + 1 );
		if ( sizes[ far ] !== 0 ) {

			return sizes[ far ];

		}

		let size = 1;
		if ( far > 0 ) {

			for ( let which = 0; which < 6; which ++ ) {

				const other = this._neighbour( node, which );
				if ( other.lift > node.lift && this._downhill( other ) === node ) {

					size = Math.max( size, 1 + this._size( other, far - 1 ) );

				}

			}

		}

		sizes[ far ] = size;
		return size;

	}

	/**
	 * The height of the bed at a point. On land, so far below the land as its valley has cut - but a
	 * river comes to the sea at the sea's level, not far under it; under the sea, the sea floor, and
	 * lower than any river's mouth. Either way a point's bed is never higher than the bed of a point that drains to it.
	 */
	_bed( node ) {

		if ( node.lift < 0 ) {

			return Math.min( node.lift, f( f( - 0.7 ) - f( f( 0.1 ) * this._settings.riverFull ) ) );

		}

		const size = this._size( node );
		return Math.max( f( node.lift - cut( size ) ), f( - 0.5 - f( f( 0.1 ) * size ) ) );

	}

	/** Half the width of the water in a valley of a size (m): none until enough valleys have run together. */
	_halfWidth( size ) {

		const settings = this._settings;
		if ( size < settings.streamFrom ) {

			return 0;

		}

		const grown = f( f( size - settings.streamFrom + 1 ) / f( settings.riverFull - settings.streamFrom + 1 ) );
		return Math.max( f( f( settings.riverHalfWidth * grown ) * f( Math.sqrt( grown ) ) ), f( 0.4 ) );

	}

	/** How far to either side a valley of a size reaches (m). */
	_reachOf( size ) {

		return Math.min( this.widestReach, f( 26 + f( 14 * size ) ) );

	}

	/**
	 * Gathers the stretches of valley, and the pools, that come within reach of a piece of ground:
	 * all that is needed to shape the ground there, whoever asks and whenever.
	 * @param {number} minX One corner of the ground (x, z).
	 * @param {number} minY
	 * @param {number} maxX The corner opposite.
	 * @param {number} maxY
	 * @param {Reaches} into Added to (not emptied).
	 */
	gather( minX, minY, maxX, maxY, into ) {

		// (A valley can begin a point and a half away from where it passes: points are looked at that far out.)
		minX = f( minX - Pulled ); minY = f( minY - Pulled ); maxX = f( maxX + Pulled ); maxY = f( maxY + Pulled );   // (the ground there may lie this far off on the drawing)
		const seed = this._seed, spacing = this._spacing, rows = this._rows, widest = this.widestReach;
		const margin = f( widest + f( spacing * f( 1.9 ) ) );
		const j0 = Math.floor( f( f( minY - margin ) / rows ) ) | 0, j1 = Math.ceil( f( f( maxY + margin ) / rows ) ) | 0;
		const i0 = ( Math.floor( f( f( minX - margin ) / spacing ) ) | 0 ) - 1, i1 = Math.ceil( f( f( maxX + margin ) / spacing ) ) | 0;
		const way = this._way;
		for ( let j = j0; j <= j1; j ++ ) {

			for ( let i = i0; i <= i1; i ++ ) {

				const node = this._nodeAt( i, j );
				if ( node.lift < - 1.5 ) {

					continue;

				}

				const to = this._downhill( node );
				const size = this._size( node );
				const reach = this._reachOf( size );
				if ( to === node ) {

					// The bottom of a hollow: what runs into it stands there as a pool.
					if ( size >= 2 && node.lift >= 0 ) {

						const pool = f( f( spacing * f( f( 0.10 ) + f( f( 0.03 ) * size ) ) ) * f( f( 0.7 ) + f( f( 0.6 ) * Noise.chance( node.i, node.j, seed ^ 0xB3 ) ) ) );
						if ( near( node.x, node.y, node.x, node.y, f( pool + widest ), minX, minY, maxX, maxY ) ) {

							const bed = this._bed( node );
							into.add( node.x, node.y, node.x, node.y, bed, bed, 0, 0, reach, pool );

						}

					}

					continue;

				}

				// Its way down to the next point, bent: a middle pushed aside, and each half's middle again.
				const lineX = f( to.x - node.x ), lineY = f( to.y - node.y );
				const asideX = - lineY, asideY = lineX;
				way[ 0 ] = node.x; way[ 1 ] = node.y;
				way[ 8 ] = to.x; way[ 9 ] = to.y;
				let bend = f( WindingTwice * f( Noise.chance( node.i, node.j, seed ^ 0xB4 ) - 0.5 ) );
				way[ 4 ] = f( f( node.x + f( 0.5 * lineX ) ) + f( asideX * bend ) );
				way[ 5 ] = f( f( node.y + f( 0.5 * lineY ) ) + f( asideY * bend ) );
				bend = f( Winding * f( Noise.chance( node.i, node.j, seed ^ 0xB5 ) - 0.5 ) );
				way[ 2 ] = f( f( 0.5 * f( way[ 0 ] + way[ 4 ] ) ) + f( asideX * bend ) );
				way[ 3 ] = f( f( 0.5 * f( way[ 1 ] + way[ 5 ] ) ) + f( asideY * bend ) );
				bend = f( Winding * f( Noise.chance( node.i, node.j, seed ^ 0xB6 ) - 0.5 ) );
				way[ 6 ] = f( f( 0.5 * f( way[ 4 ] + way[ 8 ] ) ) + f( asideX * bend ) );
				way[ 7 ] = f( f( 0.5 * f( way[ 5 ] + way[ 9 ] ) ) + f( asideY * bend ) );
				let length = 0;
				for ( let n = 0; n < 4; n ++ ) {

					length = f( length + distance( way[ 2 * n ], way[ 2 * n + 1 ], way[ 2 * n + 2 ], way[ 2 * n + 3 ] ) );

				}

				const sizeTo = this._size( to );
				const bedFrom = this._bed( node ), bedTo = this._bed( to ), widthFrom = this._halfWidth( size ), widthTo = this._halfWidth( sizeTo ), reachTo = this._reachOf( sizeTo );
				let gone = 0;
				for ( let n = 0; n < 4; n ++ ) {

					const fromX = way[ 2 * n ], fromY = way[ 2 * n + 1 ], toX = way[ 2 * n + 2 ], toY = way[ 2 * n + 3 ];
					const begins = f( gone / length );
					gone = f( gone + distance( fromX, fromY, toX, toY ) );
					const ends = f( gone / length );
					if ( near( fromX, fromY, toX, toY, widest, minX, minY, maxX, maxY ) ) {

						into.add(
							fromX, fromY, toX, toY,
							f( bedFrom + f( f( bedTo - bedFrom ) * begins ) ), f( bedFrom + f( f( bedTo - bedFrom ) * ends ) ),
							f( widthFrom + f( f( widthTo - widthFrom ) * begins ) ), f( widthFrom + f( f( widthTo - widthFrom ) * ends ) ),
							f( reach + f( f( f( reachTo - reach ) * 0.5 ) * f( begins + ends ) ) ), 0 );

					}

				}

			}

		}

	}

	/**
	 * Cuts the valleys into the land at a spot.
	 * @param {number} spotX The spot, as it lies on the drawing of the valleys (onTheDrawing).
	 * @param {number} spotY
	 * @param {number} lift How high the land lies there before (m).
	 * @param {number} widest The furthest a valley reaches (widestReach): a valley further off than that is as good as none.
	 * @param {Reaches} reaches The stretches of valley within reach, from gather().
	 * @param {Carved} into Written to and given back.
	 */
	static carve( spotX, spotY, lift, widest, reaches, into ) {

		// Each valley within reach cuts the land down to its own floor - wholly in its bed, not at all
		// at its edge - and the ground is as low as the deepest cut leaves it: water wears land away,
		// it does not heap it up. So a bend is as wide as its two stretches together, and where
		// valleys meet (their beds agree there) the lower floor runs through.
		let lowest = FloatMax, floors = 0, water = - Infinity, wet = 0, nearest = widest, second = widest;
		const data = reaches.data, end = reaches.count * Reaches.Floats;
		for ( let r = 0; r < end; r += Reaches.Floats ) {

			const reachFromX = data[ r ], reachFromY = data[ r + 1 ], reachSide = data[ r + 8 ], reachPool = data[ r + 9 ];
			let away, bed, width;
			if ( reachPool > 0 ) {

				away = distance( spotX, spotY, reachFromX, reachFromY );
				bed = data[ r + 4 ]; width = 0;

			} else {

				const lineX = f( data[ r + 2 ] - reachFromX ), lineY = f( data[ r + 3 ] - reachFromY );
				const fromX = f( spotX - reachFromX ), fromY = f( spotY - reachFromY );
				const along = clamp( f( f( f( fromX * lineX ) + f( fromY * lineY ) ) / f( f( lineX * lineX ) + f( lineY * lineY ) ) ), 0, 1 );
				away = distance( fromX, fromY, f( lineX * along ), f( lineY * along ) );
				bed = f( data[ r + 4 ] + f( f( data[ r + 5 ] - data[ r + 4 ] ) * along ) );
				width = f( data[ r + 6 ] + f( f( data[ r + 7 ] - data[ r + 6 ] ) * along ) );

			}

			const off = clamp( f( away - reachPool ), 0, widest );
			if ( off < nearest ) {

				second = nearest; nearest = off;

			} else if ( off < second ) {

				second = off;

			}

			if ( away >= f( reachSide + reachPool ) ) {

				continue;

			}

			// The valley across: its bed, deepest in the middle; a bank; then a floor that rises gently away.
			const deep = reachPool > 0 ? PoolDeep : width > 0 ? Math.min( f( f( 0.35 ) + f( f( 0.22 ) * f( Math.pow( width, 0.75 ) ) ) ), f( 1.5 * width ) ) : 0;   // (a stream begins as a trickle)
			const surface = f( bed + deep ), bankTop = f( surface + f( 0.35 ) );
			let floor, edge;
			if ( reachPool > 0 ) {

				const inside = f( away / reachPool );
				floor = inside < 1
					? f( bed - f( f( 1.8 ) * f( 1 - f( inside * inside ) ) ) )
					: Math.min( f( bed + f( f( 0.12 ) * f( away - reachPool ) ) ), f( bankTop + f( f( 0.03 ) * f( away - reachPool ) ) ) );
				edge = f( reachPool + f( f( bankTop - bed ) / f( 0.12 ) ) );

			} else if ( width <= 0 ) {

				floor = f( bed + Math.min( f( f( f( 0.0012 ) * away ) * away ), f( f( 0.04 ) * away ) ) );   // a dry valley: a rounded bottom
				edge = 2;

			} else {

				const bedded = f( bed + f( f( 0.85 ) * deep ) );
				const bank = f( f( bankTop - bedded ) / f( 0.45 ) );
				floor = away <= width
					? f( bed + f( f( f( f( 0.85 ) * deep ) * f( away / width ) ) * f( away / width ) ) )
					: Math.min( f( bedded + f( f( 0.45 ) * f( away - width ) ) ), f( bankTop + f( f( 0.03 ) * f( f( away - width ) - bank ) ) ) );
				edge = f( width + bank );

			}

			const claim = f( 1 - Noise.smooth( f( edge + 2 ), f( reachSide + reachPool ), away ) );
			lowest = Math.min( lowest, f( lift + f( f( floor - lift ) * claim ) ) );
			floors = Math.max( floors, claim );
			if ( deep > 0 ) {

				if ( away < f( edge + 1 ) ) {

					// (Not as the original has it, which takes the stretch's surface as it is, out to here and
					// no further. Where two stretches lie side by side - where a stream comes in, or round a
					// bend - a spot is beside a higher part of the one than of the other, and the water stood
					// a hand higher inside the one's reach than just outside it: a step in its surface, across
					// the river and into its bank. Past the stretch's own edge of the water its surface now
					// falls away, so that the other's takes over without a step. Its own banks stand over it
					// there, and are as they were.)
					const shore = reachPool > 0 ? f( reachPool + f( deep / f( 0.12 ) ) ) : f( width + f( f( f( 0.15 ) * deep ) / f( 0.45 ) ) );
					water = Math.max( water, f( surface - f( SurfaceFalls * Noise.smooth( shore, f( edge + 1 ), away ) ) ) );

				}

				wet = Math.max( wet, f( 1 - Noise.smooth( edge, f( edge + ( reachPool > 0 ? 80 : f( 12 + f( 10 * width ) ) ) ), away ) ) );   // (a river wets its banks further than a stream)

			}

		}

		// (Where two valleys are about as near - the top of the ridge between them, the fork where they meet - a little nearer than either: ridges with rounded tops.)
		const both = f( Math.max( f( RidgeRounded - f( second - nearest ) ), 0 ) / RidgeRounded );
		nearest = Math.max( f( nearest - f( f( f( 0.25 * RidgeRounded ) * both ) * both ) ), 0 );
		if ( floors <= 0 ) {

			into.height = lift; into.water = - Infinity; into.level = - Infinity; into.valley = 0; into.wet = 0; into.away = nearest;
			return into;

		}

		const height = lowest;
		into.height = height; into.water = water > height ? water : - Infinity; into.level = water; into.valley = floors; into.wet = wet; into.away = nearest;
		return into;

	}

	// ---- For looking at the network itself: tests, and pictures ----

	/** The point of the network nearest a spot: its numbers i and j. */
	pointNear( x, y ) {

		const j = roundToEven( f( y / this._rows ) ) | 0;
		return { i: roundToEven( f( f( x / this._spacing ) - f( 0.5 * ( j & 1 ) ) ) ) | 0, j };

	}

	/**
	 * A point of the network as anyone may see it.
	 * @returns {{ spot: {x: number, y: number}, bed: number, size: number, halfWidth: number, ends: number }}
	 * spot: where it lies (x, z); bed: the height of the valley's bed there (m); size: how long
	 * the longest way down to it is, in points, up to the size of a full river; halfWidth: half the
	 * width of its water (m), 0 if it runs dry; ends: whether its water goes on, or the point is
	 * in the sea, or the bottom of a hollow (End).
	 */
	pointAt( i, j ) {

		const node = this._nodeAt( i, j );
		const size = this._size( node );
		const ends = node.lift < 0 ? End.Sea : this._downhill( node ) === node ? End.Lake : End.GoesOn;
		return { spot: this._onTheGround( node.x, node.y ), bed: this._bed( node ), size, halfWidth: this._halfWidth( size ), ends };

	}

	/** The point a point's water goes to; itself if it goes nowhere. */
	downhillOf( i, j ) {

		const to = this._downhill( this._nodeAt( i, j ) );
		return { i: to.i, j: to.j };

	}

	/** How many points have been worked out so far. */
	get pointsKnown() {

		return this._nodes.size;

	}

}

/** 3.2f and 0.7f: how far the broad and the fine pull. */
const Broadly = f( 3.2 ), Finely = f( 0.7 );

/** How deep a pool stands. */
const PoolDeep = f( 0.9 );

/** How far below the land a valley of a size has cut its bed (m). */
function cut( size ) {

	return f( 0.5 + f( f( 1.05 ) * f( Math.pow( size, f( 1.15 ) ) ) ) );

}

/** Vector2.Distance */
function distance( ax, ay, bx, by ) {

	const dx = f( ax - bx ), dy = f( ay - by );
	return f( Math.sqrt( f( f( dx * dx ) + f( dy * dy ) ) ) );

}

/** True if a line from one spot to another comes within a distance of a piece of ground. */
function near( fromX, fromY, toX, toY, within, minX, minY, maxX, maxY ) {

	return f( Math.max( fromX, toX ) + within ) >= minX && f( Math.min( fromX, toX ) - within ) <= maxX
		&& f( Math.max( fromY, toY ) + within ) >= minY && f( Math.min( fromY, toY ) - within ) <= maxY;

}

/** MathF.Round: to the nearest whole number, a half going to the even one. */
function roundToEven( x ) {

	const down = Math.floor( x ), over = x - down;
	return over < 0.5 ? down : over > 0.5 ? down + 1 : ( down % 2 === 0 ? down : down + 1 );

}
