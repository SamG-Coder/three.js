// Port of SmartWorld/Biomes/Biome.cs. Floats are single precision throughout (see Noise.js).

import { clamp } from './Noise.js';
import { Soil, SoilCover, GrassCover, LitterCover, HerbCover, GroundCover } from './GroundCover.js';
import { GroundPatches } from './GroundCovers.js';

const f = Math.fround;

/**
 * A kind of country: what grows there, what the ground is like, how rough it lies. A biome is
 * data - a row in Biome.All - and a new one is one more row: where in the range of climates it
 * belongs, and what it is like. Nothing else in the world needs to know its name.
 */
export class Biome {

	/**
	 * @param {string} name What it is called.
	 * @param {[number, number]} warmth The mean temperatures it is found between (degrees C).
	 * @param {[number, number]} rain The yearly rainfall it is found between (mm).
	 * @param {[number, number, number]} colour Its colour on a map (linear red, green, blue).
	 * @param {number} rough How far its ground rises and falls over a few tens of metres, besides the lie of the land (m).
	 * @param {number} lush How much grows on it, 0 (bare) to 1 (thick): for whoever plants it.
	 * @param {GroundCover} ground What covers its ground, near to: the soil where it is bare, the grass, what lies on it, other plants.
	 * @param {GroundPatches} patches How much of it lies in patches of different ground: worn, shaded, damp, stony.
	 */
	constructor( name, warmth, rain, colour, rough, lush, ground, patches ) {

		this.name = name;
		this.warmth = { x: f( warmth[ 0 ] ), y: f( warmth[ 1 ] ) };
		this.rain = { x: f( rain[ 0 ] ), y: f( rain[ 1 ] ) };
		this.colour = { x: f( colour[ 0 ] ), y: f( colour[ 1 ] ), z: f( colour[ 2 ] ) };
		this.rough = f( rough );
		this.lush = f( lush );
		this.ground = ground;
		this.patches = patches;

		/** The number a biome is known by: its place in Biome.All. */
		this.number = 255;

	}

	/**
	 * How well a climate suits the biome: 1 well inside its range of warmth and rain, falling
	 * away over a few degrees and a few hundred millimetres past its edges. Between two biomes
	 * both suit a little, and the country is some of each.
	 */
	suits( warmth, rain ) {

		const Degrees = 2.5;
		const warm = f( Math.min( f( warmth - this.warmth.x ), f( this.warmth.y - warmth ) ) / Degrees );
		const margin = f( 60 + f( Twelfth * rain ) );   // (a hundred millimetres matters in a desert and not in a jungle)
		const wet = f( Math.min( f( rain - this.rain.x ), f( this.rain.y - rain ) ) / margin );
		return f( clamp( f( 0.5 + f( 0.5 * warm ) ), 0, 1 ) * clamp( f( 0.5 + f( 0.5 * wet ) ), 0, 1 ) );

	}

}

const Twelfth = f( 0.12 );

// What covers the ground in each. Grassland is the dry lawn of the first lawn photographs and
// the couch grass of the later ones - green and dead in patches, with tussocks, worn through to
// a pale crust where it is driest; woodland has the leaf litter, creepers and bark of the later
// ones; the desert the crust, sand and gravel. The others are judged from those: wetter is
// greener and longer, drier is more straw and more bare ground. Taiga, tundra, snow and rock
// were not photographed.

// (Named as the C#'s named arguments are.)
const grass = ( { living, cover, patchiness, height, tussocks = 0 } ) => new GrassCover( living, cover, patchiness, height, tussocks );
const litter = ( { thatch = 0, leaves = 0, mulch = 0, gravel = 0, stones = 0 } ) => new LitterCover( thatch, leaves, mulch, gravel, stones );
const herbs = ( { weeds = 0, creepers = 0 } ) => new HerbCover( weeds, creepers );
const patches = ( values ) => new GroundPatches( values );
const none = [ 0, 0 ];

// ---- Where the climate decides (after Whittaker's diagram of the world's biomes: warmth one way, rain the other) ----
Biome.IceCap = new Biome( 'Ice cap', [ - 60, - 9 ], [ 0, 9000 ], [ 0.80, 0.84, 0.88 ], 0.5, 0.0,
	GroundCover.bare( Soil.Snow ), GroundPatches.None );

Biome.Tundra = new Biome( 'Tundra', [ - 9, - 1 ], [ 0, 9000 ], [ 0.42, 0.42, 0.30 ], 0.9, 0.25,
	new GroundCover( new SoilCover( Soil.Loam, Soil.Stone, 0.2 ),
		grass( { living: 0.45, cover: 0.85, patchiness: 0.55, height: 0.035, tussocks: 0.15 } ),
		litter( { thatch: 0.65, gravel: 0.15, stones: 0.1 } ),
		herbs( { weeds: 0.15, creepers: 0.2 } ) ),
	patches( { worn: 0.12, wornTo: Soil.Stone, damp: 0.2, stony: 0.2 } ) );

Biome.Taiga = new Biome( 'Taiga', [ - 1, 6 ], [ 300, 9000 ], [ 0.10, 0.22, 0.13 ], 1.4, 0.8,
	new GroundCover( new SoilCover( Soil.Loam, Soil.SandySoil, 0.3 ),
		grass( { living: 0.70, cover: 0.60, patchiness: 0.65, height: 0.07 } ),
		litter( { thatch: 0.7, leaves: 0.2, mulch: 0.25 } ),
		herbs( { weeds: 0.3, creepers: 0.25 } ) ),
	patches( { worn: 0.1, wornTo: Soil.SandySoil, shaded: 0.5, damp: 0.15 } ) );

Biome.ColdSteppe = new Biome( 'Cold steppe', [ - 1, 9 ], [ 0, 300 ], [ 0.48, 0.42, 0.27 ], 0.8, 0.3,
	new GroundCover( new SoilCover( Soil.Crust, Soil.SandySoil, 0.3, 0.5 ),
		grass( { living: 0.30, cover: 0.55, patchiness: 0.5, height: 0.09, tussocks: 0.55 } ),
		litter( { thatch: 0.85, gravel: 0.2, stones: 0.08 } ),
		herbs( { weeds: 0.15 } ) ),
	patches( { worn: 0.3, wornTo: Soil.Crust, stony: 0.2 } ) );

Biome.Grassland = new Biome( 'Grassland', [ 6, 21 ], [ 300, 700 ], [ 0.34, 0.42, 0.14 ], 1.0, 0.55,
	new GroundCover( new SoilCover( Soil.Loam, Soil.Crust, 0.3, 0.3 ),
		grass( { living: 0.58, cover: 0.80, patchiness: 0.8, height: 0.05, tussocks: 0.3 } ),
		litter( { thatch: 0.9, leaves: 0.04 } ),
		herbs( { weeds: 0.45, creepers: 0.08 } ) ),
	patches( { worn: 0.2, wornTo: Soil.Crust, shaded: 0.08, damp: 0.12, stony: 0.06 } ) );

Biome.Woodland = new Biome( 'Woodland', [ 6, 21 ], [ 700, 1500 ], [ 0.13, 0.30, 0.09 ], 1.6, 0.85,
	new GroundCover( new SoilCover( Soil.Loam, Soil.SandySoil, 0.2 ),
		grass( { living: 0.85, cover: 0.85, patchiness: 0.55, height: 0.06, tussocks: 0.08 } ),
		litter( { thatch: 0.45, leaves: 0.35, mulch: 0.05 } ),
		herbs( { weeds: 0.55, creepers: 0.2 } ) ),
	patches( { worn: 0.12, wornTo: Soil.SandySoil, shaded: 0.45, damp: 0.15 } ) );

Biome.Rainforest = new Biome( 'Temperate rainforest', [ 6, 21 ], [ 1500, 9000 ], [ 0.05, 0.21, 0.10 ], 1.8, 1.0,
	new GroundCover( new SoilCover( Soil.Loam ),
		grass( { living: 1.00, cover: 0.90, patchiness: 0.35, height: 0.14 } ),
		litter( { thatch: 0.25, leaves: 0.5, mulch: 0.15 } ),
		herbs( { weeds: 0.75, creepers: 0.35 } ) ),
	patches( { shaded: 0.6, damp: 0.3 } ) );

Biome.Desert = new Biome( 'Desert', [ 9, 60 ], [ 0, 300 ], [ 0.66, 0.50, 0.28 ], 2.2, 0.05,
	new GroundCover( new SoilCover( Soil.Crust, Soil.Sand, 0.35, 0.8 ),
		grass( { living: 0.20, cover: 0.10, patchiness: 0.65, height: 0.05, tussocks: 0.2 } ),
		litter( { thatch: 0.25, gravel: 0.35, stones: 0.15 } ),
		herbs( { weeds: 0.06 } ) ),
	patches( { worn: 0.5, wornTo: Soil.Sand, stony: 0.3 } ) );

Biome.Savanna = new Biome( 'Savanna', [ 21, 60 ], [ 300, 1100 ], [ 0.52, 0.46, 0.17 ], 0.9, 0.4,
	new GroundCover( new SoilCover( Soil.Crust, Soil.Loam, 0.3, 0.5 ),
		grass( { living: 0.30, cover: 0.75, patchiness: 0.55, height: 0.16, tussocks: 0.6 } ),
		litter( { thatch: 0.95, leaves: 0.05, gravel: 0.08 } ),
		herbs( { weeds: 0.2 } ) ),
	patches( { worn: 0.25, wornTo: Soil.Crust, shaded: 0.12, stony: 0.1 } ) );

Biome.Monsoon = new Biome( 'Monsoon forest', [ 21, 60 ], [ 1100, 2200 ], [ 0.17, 0.34, 0.07 ], 1.5, 0.9,
	new GroundCover( new SoilCover( Soil.Loam ),
		grass( { living: 0.90, cover: 0.90, patchiness: 0.45, height: 0.12 } ),
		litter( { thatch: 0.35, leaves: 0.4, mulch: 0.1 } ),
		herbs( { weeds: 0.7, creepers: 0.3 } ) ),
	patches( { shaded: 0.4, damp: 0.25 } ) );

Biome.Jungle = new Biome( 'Jungle', [ 21, 60 ], [ 2200, 9000 ], [ 0.03, 0.25, 0.05 ], 1.9, 1.0,
	new GroundCover( new SoilCover( Soil.Loam ),
		grass( { living: 1.00, cover: 1.00, patchiness: 0.3, height: 0.2 } ),
		litter( { thatch: 0.2, leaves: 0.5, mulch: 0.15 } ),
		herbs( { weeds: 0.9, creepers: 0.4 } ) ),
	patches( { shaded: 0.6, damp: 0.3 } ) );

// ---- Where the ground decides, whatever the climate ----
Biome.Sea = new Biome( 'Sea', none, none, [ 0.03, 0.10, 0.22 ], 0.3, 0,
	GroundCover.bare( Soil.Sand ), GroundPatches.None );

Biome.Beach = new Biome( 'Beach', none, none, [ 0.70, 0.62, 0.42 ], 0.25, 0.05,
	new GroundCover( new SoilCover( Soil.Sand, Soil.Sand ),
		grass( { living: 0.40, cover: 0.04, patchiness: 0.7, height: 0.06, tussocks: 0.3 } ),
		litter( { thatch: 0.06, gravel: 0.1, stones: 0.05 } ),
		herbs( { weeds: 0.02 } ) ),
	patches( { worn: 0.6, wornTo: Soil.Sand, stony: 0.1 } ) );

Biome.Marsh = new Biome( 'Marsh', none, none, [ 0.16, 0.26, 0.12 ], 0.2, 0.9,
	new GroundCover( new SoilCover( Soil.Loam ),
		grass( { living: 1.00, cover: 1.00, patchiness: 0.35, height: 0.22 } ),
		litter( { thatch: 0.3, leaves: 0.1 } ),
		herbs( { weeds: 0.8, creepers: 0.4 } ) ),
	patches( { damp: 0.6 } ) );

Biome.Rock = new Biome( 'Rock', none, none, [ 0.33, 0.31, 0.29 ], 3.5, 0.05,
	new GroundCover( new SoilCover( Soil.Stone, Soil.SandySoil, 0.2 ),
		grass( { living: 0.45, cover: 0.08, patchiness: 0.7, height: 0.04, tussocks: 0.2 } ),
		litter( { thatch: 0.1, gravel: 0.5, stones: 0.5 } ),
		herbs( { weeds: 0.05 } ) ),
	patches( { worn: 0.3, wornTo: Soil.Stone, stony: 0.6 } ) );

Biome.Snow = new Biome( 'Snow', none, none, [ 0.88, 0.90, 0.93 ], 1.2, 0,
	GroundCover.bare( Soil.Snow ), GroundPatches.None );

// (Not in the original.) A wet meadow in the rains (MeadowMap.js): a thick low mat of broad leaves and
// creepers with short lush grass through it, nothing dead on it and no ground showing. No climate chooses it.
Biome.WetMeadow = new Biome( 'Wet meadow', none, none, [ 0.30, 0.52, 0.10 ], 0.2, 0.9,
	new GroundCover( new SoilCover( Soil.Loam ),
		grass( { living: 1.00, cover: 1.00, patchiness: 0.4, height: 0.14, tussocks: 0.3 } ),
		litter( { thatch: 0.04 } ),
		herbs( { weeds: 1.0, creepers: 0.8 } ) ),
	patches( { damp: 0.5 } ) );

/** The biomes the climate chooses between. One more row here is one more biome in every world. */
Biome.Climatic = Object.freeze( [ Biome.IceCap, Biome.Tundra, Biome.Taiga, Biome.ColdSteppe, Biome.Grassland, Biome.Woodland,
	Biome.Rainforest, Biome.Desert, Biome.Savanna, Biome.Monsoon, Biome.Jungle ] );

/** Every biome, climatic ones first: a biome's place here is the number it is known by in a world's data. */
Biome.All = Object.freeze( [ ...Biome.Climatic, Biome.Sea, Biome.Beach, Biome.Marsh, Biome.Rock, Biome.Snow, Biome.WetMeadow ] );

Biome.All.forEach( ( biome, number ) => {

	biome.number = number;

} );

/** What grows at a spot: the biome that prevails, the one that comes next, and how much of the second there is. */
export class BiomeMix {

	/**
	 * @param {Biome} main The biome most of the country there is.
	 * @param {Biome} other The biome it is passing into - or the same, well inside one.
	 * @param {number} otherShare How much of the country is the second, 0 to 0.5.
	 */
	constructor( main, other, otherShare ) {

		this.main = main;
		this.other = other;
		this.otherShare = otherShare;

	}

	/** Something that every biome has a number for, as it is at this spot: the two weighed together. */
	mixed( of ) {

		return f( of( this.main ) + f( f( of( this.other ) - of( this.main ) ) * this.otherShare ) );

	}

	/** The colour on a map (Vector3.Lerp of the two). */
	get colour() {

		const a = this.main.colour, b = this.other.colour, t = this.otherShare, s = f( 1 - t );
		return { x: f( f( a.x * s ) + f( b.x * t ) ), y: f( f( a.y * s ) + f( b.y * t ) ), z: f( f( a.z * s ) + f( b.z * t ) ) };

	}

	/** The country a climate gives: the biome it suits best, and the next. */
	static for( warmth, rain ) {

		let best = Biome.Grassland, next = Biome.Grassland;
		let bestSuits = - 1, nextSuits = - 1;
		const climatic = Biome.Climatic;
		for ( let n = 0; n < climatic.length; n ++ ) {

			const biome = climatic[ n ];
			const suits = biome.suits( warmth, rain );
			if ( suits > bestSuits ) {

				next = best; nextSuits = bestSuits;
				best = biome; bestSuits = suits;

			} else if ( suits > nextSuits ) {

				next = biome; nextSuits = suits;

			}

		}

		const share = nextSuits <= 0 ? 0 : f( nextSuits / f( bestSuits + nextSuits ) );
		return new BiomeMix( best, share > 0 ? next : best, share );

	}

	/** The same country with so much of it given over to another biome: where the ground has its say. */
	giving( to, share ) {

		return share <= 0 ? this : share >= 0.5 ? new BiomeMix( to, this.main, f( 1 - share ) ) : new BiomeMix( this.main, to, share );

	}

}
