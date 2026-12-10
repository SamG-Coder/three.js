// Port of SmartWorld/Maps/BiomeMap.cs. Floats are single precision throughout (see Noise.js).

import { Noise, Tau, clamp } from './Noise.js';
import { WorldSettings } from './WorldSettings.js';
import { Continents, Lift, MassShare } from './Continents.js';
import { Drainage, Reaches, Carved, End } from './Drainage.js';
import { Climate } from './Climate.js';
import { Biome, BiomeMix } from './Biome.js';
import { WorldMap, GroundPoint } from './WorldMap.js';

const f = Math.fround;

/**
 * The spacings (m) of the points the broad layers are worked out at when a square finer than
 * that is filled: between them they are drawn smoothly through. A fine square uses the first, a
 * coarser one the second, and one coarser still works them out at every point.
 */
const BroadFine = 8, BroadCoarse = 32;

/** The blocks a square is filled in - the valleys near are gathered once a block: so many points along a side at most, and no longer than so many metres. */
const Block = 32;
const BlockLength = 128;

/**
 * A square coarser than this (m between points) is filled without the valleys: the widest is a
 * few points across at most, a river a fraction of one - and gathering them over the tens of
 * kilometres such a square covers would cost far more than everything else in it.
 */
const NoValleysPast = 128;

/** The numbers the broad layers come to at a spot: the lift (3), the wandering of the climate (2), how the land lies, the unevenness of the shore, the crests of the mountains. */
const Layers = 8;

/** How high above the sea, or deep under it, the land still counts as shore (m). */
const Shore = 26;

/** 1f - Continents.MassShare, as the compiler works it out. */
const CrestShare = f( 1 - MassShare );

/**
 * An endless land made from a seed. Nothing of it is stored and nothing is simulated: what the
 * world is like at a spot is worked out from the spot and the seed, a layer at a time -
 *  1. Continents: land and sea, uplands, ranges of mountains;
 *  2. Drainage: where water runs down that land, and the valleys it cuts - rivers that join, widen and reach the sea;
 *  3. Climate: how warm and how wet, given the land;
 *  4. Biome: what grows in that climate, one kind of country passing into the next;
 *  5. and last the lie of the ground itself: the swells, crags and small ups and downs each kind of country has.
 * Each layer only reads the ones before it, so one can be changed, or another put between, without
 * the rest knowing. Because every point stands on its own, any square of the world can be made
 * at any time, as finely as wanted, and always meets its neighbours exactly.
 */
export class BiomeMap extends WorldMap {

	/**
	 * @param {number} seed The number the world is made from (an int): the same number, the same world.
	 * @param {WorldSettings} [settings]
	 */
	constructor( seed, settings = null ) {

		super();

		/** The number the world is made from: the same number, the same world. */
		this.seed = seed | 0;
		this.settings = settings instanceof WorldSettings ? settings : new WorldSettings( settings ?? {} );
		this._seed = Noise.hash( this.seed, 0x5EED, 0x9E3779B9 );
		this._continents = new Continents( this._seed, this.settings );
		const lifted = new Lift();
		this._drainage = new Drainage( this._seed, this.settings, ( x, y ) => this._continents.at( x, y, lifted ).height );
		this._climate = new Climate( this._seed, this.settings );

		this._crests = f( f( 0.42 ) * this.settings.rangeSize );
		this._highest = f( this.settings.uplandHeight + f( 0.75 * this.settings.mountainHeight ) );

		// What the C# keeps one of to a thread, or on the stack: here one to a map.
		this._reaches = new Reaches();
		this._broad = new Float32Array( 0 );
		this._drawn = new Float32Array( Layers );
		this._lift = new Lift();
		this._wander = { x: 0, y: 0 };
		this._carved = new Carved();
		this._weather = { warmth: 0, rain: 0 };
		this._point = new GroundPoint();

	}

	get name() {

		return `Biomes, seed ${ this.seed }`;

	}

	_shoreAt( x, y ) {

		return Noise.layered( x, y, 1300, 4, this._seed ^ 0xD6 );

	}

	_crestAt( x, y ) {

		return Noise.ridged( x, y, this._crests, 3, this._seed ^ 0xD5 );

	}

	/** @param {{x: number, y: number}} spot */
	heightAt( spot ) {

		return this.at( spot ).height;

	}

	/**
	 * A good place to stand near a spot: dry land, not steep, where something grows - the nearest
	 * found going round the spot in widening rings; the spot itself if there is none within 30 km.
	 * @param {{x: number, y: number}} near
	 * @returns {{x: number, y: number}}
	 */
	findLand( near ) {

		const nearX = f( near.x ), nearY = f( near.y );
		for ( let ring = 0; ring <= 30000; ring = f( ring + 60 ) ) {

			const round = Math.max( 1, Math.trunc( f( f( Tau * ring ) / 60 ) ) );
			for ( let n = 0; n < round; n ++ ) {

				const turned = f( f( Tau * n ) / round );
				const spot = { x: f( nearX + f( ring * f( Math.cos( turned ) ) ) ), y: f( nearY + f( ring * f( Math.sin( turned ) ) ) ) };
				const point = this.at( spot );
				if ( point.underWater || point.height < 2 || point.biomes.main.ground.grass.cover < f( 0.3 ) ) {

					continue;

				}

				const steep = f( Math.max(
					Math.abs( f( this.at( { x: f( spot.x + 2 ), y: spot.y } ).height - point.height ) ),
					Math.abs( f( this.at( { x: spot.x, y: f( spot.y + 2 ) } ).height - point.height ) ) ) / 2 );
				if ( steep < f( 0.15 ) ) {

					return spot;

				}

			}

		}

		return { x: nearX, y: nearY };

	}

	/**
	 * The world at a spot.
	 * @param {{x: number, y: number}} spot
	 * @returns {GroundPoint} A new one.
	 */
	at( spot ) {

		const x = f( spot.x ), y = f( spot.y );
		const reaches = this._reaches;
		reaches.clear();
		this._drainage.gather( x, y, x, y, reaches );
		const point = this._shapeHere( x, y, this._continents.at( x, y, this._lift ), reaches );
		return new GroundPoint( point.height, point.water, point.warmth, point.rain, point.biomes, point.wet );

	}

	/**
	 * How much a range's crests and faces stand above the mass it was lifted by, 0 to about 1, at a
	 * spot that so much a ridge between valleys (`rise`, 0 in a valley floor).
	 * Mountains are not smooth swells: their crests are sharp and run on unevenly, their faces are
	 * worn into gullies that branch, steepest under the crests, with crags and ledges on them. Made
	 * of noise whose finer layers are damped where the coarser ones are already steep (as water and
	 * frost leave a mountain: smooth where nothing stays, rough where it does), pushed about so that
	 * nothing lines up, the broadest layers folded to give crests.
	 */
	_mountainAt( x, y, crest, rise ) {

		const seed = this._seed;
		const pushedX = f( x + f( 260 * Noise.layered( x, y, 900, 2, seed ^ 0xD7 ) ) );
		const pushedY = f( y + f( 260 * Noise.layered( f( x - 4211 ), f( y + 1907 ), 900, 2, seed ^ 0xD8 ) ) );

		// Crests: the broad shape folded sharp along its middle line, a few kilometres between them.
		let ridges = f( 1 - Math.abs( Noise.layered( pushedX, pushedY, 1700, 3, seed ^ 0xD9 ) ) );
		ridges = f( ridges * ridges );

		// The faces: worn noise from a few hundred metres down to some ten metres.
		const faces = Noise.worn( pushedX, pushedY, 520, 7, Worn, seed ^ 0xD3 );

		// Crags: sharp ledges and buttresses, where the face is already high.
		const crags = Noise.ridged( pushedX, pushedY, 140, 3, seed ^ 0xDA );

		// (Scaled so that on average a range stands as high as it did when it was smooth.)
		const body = f( f( f( f( 0.42 ) * ridges ) + f( f( 0.28 ) * crest ) ) + f( f( 0.30 ) * faces ) );
		// (The valleys still cut in, but the ridges between them count for less than the crests and the
		// faces: on a mountain they would stand in rows like the teeth of a comb.)
		return f( f( f( f( 1.45 ) * body ) * f( f( 0.65 ) + f( f( 0.35 ) * rise ) ) ) + f( f( f( 0.2 ) * crags ) * body ) );

	}

	/** The ground at a spot with the broad layers worked out there and then (only as much of them as the spot calls for). */
	_shapeHere( x, y, lift, reaches ) {

		const wander = this._climate.wander( x, y, this._wander );
		return this._shape( x, y, lift.height, lift.inland, lift.mountains, wander.x, wander.y, this._drainage.lieAt( x, y ),
			Math.abs( lift.height ) < Shore ? this._shoreAt( x, y ) : 0, lift.mountains > 0 ? this._crestAt( x, y ) : 0, reaches );

	}

	/**
	 * The ground at a spot, given the broad layers there and the valleys within reach.
	 * The answer is one GroundPoint used over again (its `biomes` is new each time).
	 */
	_shape( x, y, liftHeight, liftInland, liftMountains, wanderX, wanderY, lie, shoreline, crest, reaches ) {

		const seed = this._seed, settings = this.settings, drainage = this._drainage;
		const drawn = drainage.onTheDrawing( x, y );
		const carved = Drainage.carve( drawn.x, drawn.y, liftHeight, drainage.widestReach, reaches, this._carved );
		const weather = this._climate.at( wanderX, wanderY, carved.height, liftInland, liftMountains, carved.wet, this._weather );
		const warmth = weather.warmth, rain = weather.rain;
		let mix = BiomeMix.for( warmth, rain );

		// The lie of the ground: swells as rough as the country is, crags in the mountains, and the
		// small ups and downs no ground is without - but none of it in a river's bed or on its banks,
		// where the water has had the last word, and little under the sea.
		const open = f( 1 - carved.valley );
		const dry = f( f( 0.3 ) + f( f( 0.7 ) * Noise.smooth( - 4, 1.5, carved.height ) ) );
		const rough = f( mix.main.rough + f( f( mix.other.rough - mix.main.rough ) * mix.otherShare ) );
		let height = f( carved.height + f( f( f( rough * dry ) * open ) * Noise.layered( x, y, 64, 3, seed ^ 0xD1 ) ) );

		// Between the valleys the land stands up, the higher the further from any of them - so the
		// ridges run where the valleys do not, and every slope sheds its water into one: hills in the
		// lowlands, and in a range of mountains its crests and crags, on the mass the range was lifted by.
		let rise = Math.min( f( carved.away / drainage.widestReach ), 1 );
		rise = f( f( f( open * rise ) * f( f( 1.6 ) - f( f( 0.6 ) * rise ) ) ) * f( f( 0.78 ) + f( f( 0.44 ) * Noise.layered( x, y, 210, 3, seed ^ 0xD4 ) ) ) );   // (and no slope quite even)
		const onLand = Noise.smooth( f( 0.02 ), f( 0.22 ), liftInland );
		height = f( height + f( f( f( 18 * onLand ) * rise ) * clamp( f( 0.5 + f( f( 0.8 ) * lie ) ), f( 0.08 ), 1 ) ) );
		if ( liftMountains > 0 ) {

			height = f( height + f( f( f( CrestShare * settings.mountainHeight ) * liftMountains ) * this._mountainAt( x, y, crest, rise ) ) );

		}

		// Along the shore the same land, a few metres higher here and lower there: coves, spits, islets.
		const shore = f( 1 - Noise.smooth( 2, Shore, Math.abs( liftHeight ) ) );
		if ( shore > 0 ) {

			height = f( height + f( f( f( 4.5 * shore ) * open ) * shoreline ) );

		}

		height = f( height + f( f( f( 0.22 ) * f( f( 0.3 ) + f( f( 0.7 ) * open ) ) ) * Noise.layered( x, y, 9, 2, seed ^ 0xD2 ) ) );

		// Where the ground has its say over the climate: the sea, snow and bare rock up high, a beach, a marsh.
		const high = f( liftMountains * Noise.smooth( f( 0.45 ), f( 0.9 ), f( height / this._highest ) ) );
		if ( height < f( - 0.3 ) ) {

			mix = mix.giving( Biome.Sea, Noise.smooth( f( - 0.3 ), f( - 1.2 ), height ) );

		} else if ( warmth < - 4 && liftMountains > f( 0.05 ) ) {

			mix = mix.giving( Biome.Snow, Noise.smooth( - 4, - 9, warmth ) );

		} else if ( high > 0 ) {

			mix = mix.giving( Biome.Rock, high );

		} else if ( height < f( 1.4 ) && liftHeight < 9 ) {

			mix = mix.giving( Biome.Beach, f( 1 - Noise.smooth( f( 0.8 ), f( 1.4 ), height ) ) );

		} else if ( carved.wet > f( 0.7 ) && carved.valley > 0.5 && rain > 500 && warmth > 2 && liftHeight < 18 ) {

			mix = mix.giving( Biome.Marsh, f( f( 0.7 ) * Noise.smooth( f( 0.7 ), f( 0.95 ), carved.wet ) ) );

		}

		let water = carved.water;
		if ( height < 0 ) {

			water = Math.max( water, 0 );   // the sea

		}

		// (The water's surface beside the spot, on dry land too: the sea's, on a beach.)
		let level = carved.level;
		if ( height < 2 ) {

			level = Math.max( level, 0 );

		}

		const point = this._point;
		point.height = height;
		point.water = water > height ? water : - Infinity;
		point.level = level;
		point.warmth = warmth;
		point.rain = rain;
		point.biomes = mix;
		point.wet = carved.wet;
		return point;

	}

	/**
	 * Fills a square of the world.
	 * @param {import('./WorldMap.js').WorldTile} tile
	 */
	fill( tile ) {

		const across = tile.across;
		const spacing = f( tile.spacing );
		const originX = f( tile.origin.x ), originY = f( tile.origin.y );
		const reaches = this._reaches;
		const continents = this._continents, climate = this._climate, drainage = this._drainage;
		const lift = this._lift, wander = this._wander;

		// The broad layers, at points a few metres apart on a grid fixed in the world - so that
		// every square draws the same curve through the same points - unless the square is coarser than that itself.
		const fine = spacing < BroadFine;
		const Broad = fine ? BroadFine : BroadCoarse;
		const between = spacing < Broad;
		let firstX = 0, firstZ = 0, wide = 0;
		let broad = this._broad;
		if ( between ) {

			firstX = ( Math.floor( f( originX / Broad ) ) | 0 ) - 1;
			firstZ = ( Math.floor( f( originY / Broad ) ) | 0 ) - 1;
			wide = ( Math.ceil( f( f( ( across - 1 ) * spacing ) / Broad ) ) | 0 ) + 4;
			if ( broad.length < wide * wide * Layers ) {

				broad = this._broad = new Float32Array( wide * wide * Layers );

			}

			for ( let z = 0; z < wide; z ++ ) {

				for ( let x = 0; x < wide; x ++ ) {

					const atX = f( ( firstX + x ) * Broad ), atY = f( ( firstZ + z ) * Broad );
					continents.at( atX, atY, lift );
					climate.wander( atX, atY, wander );
					const n = ( x + z * wide ) * Layers;
					broad[ n ] = lift.height; broad[ n + 1 ] = lift.inland; broad[ n + 2 ] = lift.mountains; broad[ n + 3 ] = wander.x; broad[ n + 4 ] = wander.y;
					broad[ n + 5 ] = drainage.lieAt( atX, atY ); broad[ n + 6 ] = this._shoreAt( atX, atY ); broad[ n + 7 ] = this._crestAt( atX, atY );

				}

			}

		}

		const drawn = this._drawn;
		const block = Math.min( Math.max( Math.trunc( f( BlockLength / spacing ) ), 4 ), Block );
		const tileHeight = tile.height, tileWater = tile.water, tileLevel = tile.level, tileBiome = tile.biome, tileOther = tile.other, tileOtherShare = tile.otherShare, tileWet = tile.wet;
		for ( let blockZ = 0; blockZ < across; blockZ += block ) {

			for ( let blockX = 0; blockX < across; blockX += block ) {

				const endX = Math.min( blockX + block, across ), endZ = Math.min( blockZ + block, across );
				reaches.clear();
				if ( spacing <= NoValleysPast ) {

					drainage.gather(
						f( originX + f( blockX * spacing ) ), f( originY + f( blockZ * spacing ) ),
						f( originX + f( ( endX - 1 ) * spacing ) ), f( originY + f( ( endZ - 1 ) * spacing ) ), reaches );

				}

				for ( let row = blockZ; row < endZ; row ++ ) {

					const spotY = f( originY + f( row * spacing ) );
					for ( let column = blockX; column < endX; column ++ ) {

						const spotX = f( originX + f( column * spacing ) );
						let point;
						if ( between ) {

							through( broad, wide, f( f( spotX / Broad ) - firstX ), f( f( spotY / Broad ) - firstZ ), drawn );
							const height = drawn[ 0 ], mountains = clamp( drawn[ 2 ], 0, 1 );
							// (The shore's unevenness and the mountains' crests are too fine for the coarser of the two grids: there they are worked out at the point itself.)
							const shoreline = fine ? drawn[ 6 ] : Math.abs( height ) < Shore ? this._shoreAt( spotX, spotY ) : 0;
							const crest = fine ? drawn[ 7 ] : mountains > 0 ? this._crestAt( spotX, spotY ) : 0;
							point = this._shape( spotX, spotY, height, drawn[ 1 ], mountains, drawn[ 3 ], drawn[ 4 ], drawn[ 5 ], shoreline, crest, reaches );

						} else {

							point = this._shapeHere( spotX, spotY, continents.at( spotX, spotY, lift ), reaches );

						}

						const at = column + row * across;
						tileHeight[ at ] = point.height;
						tileWater[ at ] = point.water;
						tileLevel[ at ] = point.level;
						tileBiome[ at ] = point.biomes.main.number;
						tileOther[ at ] = point.biomes.other.number;
						tileOtherShare[ at ] = Math.trunc( f( point.biomes.otherShare * 254 ) );
						tileWet[ at ] = Math.trunc( f( f( clamp( point.wet, 0, 1 ) * 255 ) + 0.5 ) );

					}

				}

			}

		}

	}

	// ---- For looking at the rivers themselves: tests, and pictures ----

	/** The number of the point of the river network nearest a spot, for riverPoint() and downhill(): { i, j }. */
	riverPointNear( spot ) {

		return this._drainage.pointNear( f( spot.x ), f( spot.y ) );

	}

	/**
	 * A point of the network water runs down.
	 * @returns {{ spot: {x: number, y: number}, bed: number, size: number, halfWidth: number, goesOn: boolean, inSea: boolean }}
	 * spot: where it lies (x, z); bed: the height of the valley's bed there (m); size: how many
	 * valleys have run together to reach it, one after another, up to the size of a full river;
	 * halfWidth: half the width of its water (m), 0 if it runs dry; goesOn: true if its water goes
	 * on to a lower point; inSea: true if the point is under the sea. (Neither: the bottom of a
	 * hollow, where water stands as a pool.)
	 */
	riverPoint( i, j ) {

		const point = this._drainage.pointAt( i, j );
		return { spot: point.spot, bed: point.bed, size: point.size, halfWidth: point.halfWidth, goesOn: point.ends === End.GoesOn, inSea: point.ends === End.Sea };

	}

	/** The point a point's water goes on to; itself if it goes nowhere: { i, j }. */
	downhill( i, j ) {

		return this._drainage.downhillOf( i, j );

	}

	/** How many points of the river network have been worked out so far: all that a world ever keeps. */
	get riverPointsKnown() {

		return this._drainage.pointsKnown;

	}

}

/** 1.6f: how strongly steepness damps what is laid on a mountain's faces. */
const Worn = f( 1.6 );

const acrossWeights = new Float32Array( 4 ), downWeights = new Float32Array( 4 );

/**
 * Draws the numbers of the broad layers smoothly through the points of a grid that hold them: a curve that goes
 * through every point and has no crease at any (Catmull and Rom's), both ways at once.
 * @param {number} x Where along the grid, in points: between point floor(x) and the next.
 */
function through( grid, wide, x, z, into ) {

	const i = Math.floor( x ) | 0, j = Math.floor( z ) | 0;
	const u = f( x - i ), v = f( z - j );
	acrossWeights[ 0 ] = weight( f( u + 1 ) ); acrossWeights[ 1 ] = weight( u ); acrossWeights[ 2 ] = weight( f( 1 - u ) ); acrossWeights[ 3 ] = weight( f( 2 - u ) );
	downWeights[ 0 ] = weight( f( v + 1 ) ); downWeights[ 1 ] = weight( v ); downWeights[ 2 ] = weight( f( 1 - v ) ); downWeights[ 3 ] = weight( f( 2 - v ) );
	into.fill( 0 );
	for ( let b = 0; b < 4; b ++ ) {

		for ( let a = 0; a < 4; a ++ ) {

			const counts = f( acrossWeights[ a ] * downWeights[ b ] );
			const n = ( i - 1 + a + ( j - 1 + b ) * wide ) * Layers;
			for ( let k = 0; k < Layers; k ++ ) {

				into[ k ] += f( counts * grid[ n + k ] );

			}

		}

	}

}

/** How much a point so far away counts. */
function weight( away ) {

	return away < 1
		? f( 1 + f( f( away * away ) * f( f( 1.5 * away ) - 2.5 ) ) )
		: f( 2 + f( away * f( - 4 + f( away * f( 2.5 - f( 0.5 * away ) ) ) ) ) );

}
