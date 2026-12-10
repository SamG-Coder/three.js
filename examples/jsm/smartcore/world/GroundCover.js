// Port of SmartWorld/Biomes/GroundCover.cs. Floats are single precision throughout (see Noise.js).

const f = Math.fround;

/** Kinds of bare ground, where it shows between whatever grows or lies on it. */
export const Soil = Object.freeze( {
	/** Dark crumbly earth, as under a lawn. */
	Loam: 0,
	/** Pale sandy clay baked into a crust, as where a dry lawn has worn through. */
	Crust: 1,
	/** Grey sandy soil, loose and fine, with bits of bark and grit in it. */
	SandySoil: 2,
	/** Clean pale sand, as on a beach or where turf has gone. */
	Sand: 3,
	/** Bare rock and scree. */
	Stone: 4,
	/** Snow and ice. */
	Snow: 5,
} );

const Kinds = Soil.Snow + 1;
const amount = new Float32Array( Kinds );

/** What the bare ground is: one kind of soil, or two mixed, and how cracked its crust is. */
export class SoilCover {

	/**
	 * @param {number} main The kind most of it is (Soil).
	 * @param {number} other The kind some of it is.
	 * @param {number} otherShare How much of it is `other`, 0 to 0.5.
	 * @param {number} cracks How cracked it is where it has dried to a crust, 0 to 1.
	 */
	constructor( main = Soil.Loam, other = Soil.Loam, otherShare = 0, cracks = 0 ) {

		this.main = main;
		this.other = other;
		this.otherShare = f( otherShare );
		this.cracks = f( cracks );

	}

	/** Some of one and the rest of another: the two kinds that most of both are, and how much of the second. */
	static mix( from, to, share ) {

		amount.fill( 0 );
		const rest = f( 1 - share );
		amount[ from.main ] += f( f( 1 - from.otherShare ) * rest );
		amount[ from.other ] += f( from.otherShare * rest );
		amount[ to.main ] += f( f( 1 - to.otherShare ) * share );
		amount[ to.other ] += f( to.otherShare * share );

		let first = 0, second = 1;
		if ( amount[ second ] > amount[ first ] ) {

			first = 1; second = 0;

		}

		for ( let kind = 2; kind < Kinds; kind ++ ) {

			if ( amount[ kind ] > amount[ first ] ) {

				second = first; first = kind;

			} else if ( amount[ kind ] > amount[ second ] ) {

				second = kind;

			}

		}

		const both = f( amount[ first ] + amount[ second ] );
		const other = both > 0 ? f( amount[ second ] / both ) : 0;
		return new SoilCover( first, second, other, f( from.cracks + f( f( to.cracks - from.cracks ) * share ) ) );

	}

	/** This soil, with so much of it given over to another kind. */
	giving( to, share ) {

		return SoilCover.mix( this, new SoilCover( to, to, 0, this.cracks ), share );

	}

}

/** The grass: how much there is, how much of it is alive, how long it grows. */
export class GrassCover {

	/**
	 * @param {number} living Share of it that is alive, 0 to 1; the rest is dead and straw-coloured.
	 * @param {number} cover Share of the ground with grass on it, 0 (bare) to 1.
	 * @param {number} patchiness How unevenly both are spread: 0 the same everywhere, 1 lush patches next to dead ones.
	 * @param {number} height How long a full-grown blade is (m).
	 * @param {number} tussocks Clumps a hand or two across, standing out of the rest, 0 to 1.
	 */
	constructor( living = 0, cover = 0, patchiness = 0, height = 0, tussocks = 0 ) {

		this.living = f( living );
		this.cover = f( cover );
		this.patchiness = f( patchiness );
		this.height = f( height );
		this.tussocks = f( tussocks );

	}

}

/** What lies on the ground, dead or never alive. */
export class LitterCover {

	/**
	 * @param {number} thatch Dead grass, 0 to 1 (a thick mat).
	 * @param {number} leaves Fallen leaves, 0 to 1.
	 * @param {number} mulch Chips of bark and bits of twig, 0 to 1 (covering the ground).
	 * @param {number} gravel Small stones, a few millimetres to a centimetre or two, 0 to 1.
	 * @param {number} stones Stones of a few centimetres, 0 to 1.
	 */
	constructor( thatch = 0, leaves = 0, mulch = 0, gravel = 0, stones = 0 ) {

		this.thatch = f( thatch );
		this.leaves = f( leaves );
		this.mulch = f( mulch );
		this.gravel = f( gravel );
		this.stones = f( stones );

	}

}

/** Plants other than grass. */
export class HerbCover {

	/**
	 * @param {number} weeds Rosettes of broad leaves pressed to the ground, 0 to 1.
	 * @param {number} creepers A low mat of small leaves on creeping stems, flowering, 0 to 1 (covering the ground).
	 */
	constructor( weeds = 0, creepers = 0 ) {

		this.weeds = f( weeds );
		this.creepers = f( creepers );

	}

}

function lerp( a, b, t ) {

	return f( a + f( f( b - a ) * t ) );

}

function byte( share ) {

	const whole = Math.trunc( f( f( share * 255 ) + 0.5 ) );   // (int)(share * 255f + 0.5f)
	return whole < 0 ? 0 : whole > 255 ? 255 : whole;

}

function bytes( a, b, c, d ) {

	return ( byte( a ) | byte( b ) << 8 | byte( c ) << 16 | byte( d ) << 24 ) >>> 0;

}

/**
 * What covers the ground at a spot, as whoever grows the plants on it needs to know - sorted
 * into the bare ground (SoilCover), the grass (GrassCover), what lies on it (LitterCover) and the
 * other plants (HerbCover). Every biome has one (Biome.ground); a spot's is its biomes' mixed,
 * then changed by the patches of different ground any country has, and by what is there: water
 * near, a steep slope, a river over it (GroundCovers).
 */
export class GroundCover {

	constructor( soil = new SoilCover(), grass = new GrassCover(), litter = new LitterCover(), herbs = new HerbCover() ) {

		this.soil = soil;
		this.grass = grass;
		this.litter = litter;
		this.herbs = herbs;

	}

	/** Nothing growing, nothing lying: bare ground of a kind. */
	static bare( soil ) {

		return new GroundCover( new SoilCover( soil, soil ), new GrassCover( 0, 0, 0, 0.05 ), new LitterCover(), new HerbCover() );

	}

	/** Some of one and the rest of another. */
	static mix( from, to, share ) {

		const g = from.grass, h = to.grass;
		const l = from.litter, m = to.litter;
		return new GroundCover(
			SoilCover.mix( from.soil, to.soil, share ),
			new GrassCover( lerp( g.living, h.living, share ), lerp( g.cover, h.cover, share ), lerp( g.patchiness, h.patchiness, share ),
				lerp( g.height, h.height, share ), lerp( g.tussocks, h.tussocks, share ) ),
			new LitterCover( lerp( l.thatch, m.thatch, share ), lerp( l.leaves, m.leaves, share ), lerp( l.mulch, m.mulch, share ),
				lerp( l.gravel, m.gravel, share ), lerp( l.stones, m.stones, share ) ),
			new HerbCover( lerp( from.herbs.weeds, to.herbs.weeds, share ), lerp( from.herbs.creepers, to.herbs.creepers, share ) ) );

	}

	/**
	 * The sixteen numbers as sixteen bytes, four to a whole number (a uint) - this is how a map of
	 * the ground hands them on to whoever draws it (the lawn reads them back: Lawn/LawnLand.cs
	 * LawnCover, include/land.glsl). Byte 0 is the lowest byte of the whole number:
	 *
	 *   A  byte 0 grass living      byte 1 grass cover    byte 2 grass patchiness   byte 3 grass height (as a share of TallestGrass, 0.4 m)
	 *   B  byte 0 grass tussocks    byte 1 litter thatch  byte 2 litter leaves      byte 3 litter mulch
	 *   C  byte 0 litter gravel     byte 1 litter stones  byte 2 herbs weeds        byte 3 herbs creepers
	 *   D  byte 0 soil main (Soil)  byte 1 soil other     byte 2 soil other share   byte 3 soil cracks
	 *
	 * Every share is 0 to 255 for 0 to 1 (rounded: (int)(share * 255 + 0.5), kept within 0 to 255);
	 * the two kinds of soil are their numbers as they are (0 to 5). In LawnCover's counting of the
	 * sixteen: number n is byte n & 3 of whole number n >> 2.
	 *
	 * @param {Uint32Array} [into] Where to write the four whole numbers A, B, C, D; a new array of four if not given.
	 * @param {number} [at] The place of A in it.
	 * @returns {Uint32Array}
	 */
	pack( into = new Uint32Array( 4 ), at = 0 ) {

		const grass = this.grass, litter = this.litter, herbs = this.herbs, soil = this.soil;
		into[ at ] = bytes( grass.living, grass.cover, grass.patchiness, f( grass.height / TallestGrass ) );
		into[ at + 1 ] = bytes( grass.tussocks, litter.thatch, litter.leaves, litter.mulch );
		into[ at + 2 ] = bytes( litter.gravel, litter.stones, herbs.weeds, herbs.creepers );
		into[ at + 3 ] = ( soil.main | soil.other << 8 | byte( soil.otherShare ) << 16 | byte( soil.cracks ) << 24 ) >>> 0;
		return into;

	}

	/** The other way, for looking at what was packed: the sixteen numbers of a packed cover by name, each 0 to 255. */
	static unpack( packed, at = 0 ) {

		const a = packed[ at ], b = packed[ at + 1 ], c = packed[ at + 2 ], d = packed[ at + 3 ];
		return {
			grassLiving: a & 255, grassCover: a >>> 8 & 255, grassPatchiness: a >>> 16 & 255, grassHeight: a >>> 24,
			tussocks: b & 255, thatch: b >>> 8 & 255, leaves: b >>> 16 & 255, mulch: b >>> 24,
			gravel: c & 255, stones: c >>> 8 & 255, weeds: c >>> 16 & 255, creepers: c >>> 24,
			soilMain: d & 255, soilOther: d >>> 8 & 255, soilOtherShare: d >>> 16 & 255, cracks: d >>> 24,
		};

	}

}

/** The longest grass that can be told (m): the most a GrassCover.height is packed as. */
export const TallestGrass = f( 0.4 );
GroundCover.TallestGrass = TallestGrass;
