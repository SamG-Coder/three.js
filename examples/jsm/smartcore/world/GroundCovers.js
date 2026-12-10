// Port of SmartWorld/Biomes/GroundCovers.cs. Floats are single precision throughout (see Noise.js).

import { Noise, clamp } from './Noise.js';
import { Soil, SoilCover, GrassCover, LitterCover, HerbCover, GroundCover } from './GroundCover.js';

const f = Math.fround;

/**
 * How much of a kind of country lies in patches of different ground, and what the bare ground of
 * its worn patches is. No country is the same from one step to the next: the ground photographs
 * go from green lawn to crust, to sand with tussocks, to leaves under a tree, to gravel, within a
 * few metres. Each kind of patch is a share of the ground, lying where a field of its own puts it.
 */
export class GroundPatches {

	/**
	 * @param {object} [values]
	 * @param {number} [values.worn] Share of the ground worn down to bare soil: little grass, less thatch.
	 * @param {number} [values.wornTo] The soil those patches show (Soil).
	 * @param {number} [values.shaded] Share under trees: fallen leaves and bits of bark, greener and thinner grass, creepers.
	 * @param {number} [values.damp] Share in damp hollows: lush grass, creepers, weeds, little dead grass.
	 * @param {number} [values.stony] Share where stones come through: gravel and stones, less of everything else.
	 */
	constructor( { worn = 0, wornTo = Soil.Crust, shaded = 0, damp = 0, stony = 0 } = {} ) {

		this.worn = f( worn );
		this.wornTo = wornTo;
		this.shaded = f( shaded );
		this.damp = f( damp );
		this.stony = f( stony );

	}

}

/** No patches at all (the C#'s `default`: every share nothing, and worn to loam). */
GroundPatches.None = Object.freeze( new GroundPatches( { wornTo: Soil.Loam } ) );

/** The size (m) of the patches of each kind: the widths they come in. */
const WornSize = 7, ShadedSize = 22, DampSize = 12, StonySize = 4.5;

/** How soft a patch's edge is, in the field that places it. */
const Edge = f( 0.13 );

function smooth( from, to, x ) {

	const t = clamp( f( f( x - from ) / f( to - from ) ), 0, 1 );
	return f( f( t * t ) * f( 3 - f( 2 * t ) ) );

}

/**
 * What covers the ground at any spot: its biomes' covers mixed, then made patchy (GroundPatches),
 * then changed by the place - greener near water, barer and stonier on a steep slope, bare under
 * water. A layer of its own: it reads only the biomes and the lie of the land, and the same spot
 * always gives the same answer.
 */
export class GroundCovers {

	/** @param {number} seed The world's seed (an int). */
	constructor( seed ) {

		this._seed = Noise.hash( seed | 0, 0x6C0B, 0x85EBCA6B );

	}

	/**
	 * @param {number} spotX Where (x, z; m).
	 * @param {number} spotY
	 * @param {import('./Biome.js').Biome} main The biome most of the country is.
	 * @param {import('./Biome.js').Biome} other The biome it is passing into.
	 * @param {number} otherShare How much of it is the second, 0 to 0.5.
	 * @param {number} wet How near water, 0 to 1.
	 * @param {number} steep How steep the ground is: rise over run.
	 * @param {number} depth How deep water stands on it (m).
	 * @param {number} spacing How far apart the spots asked about are (m): patches much smaller than that are taken as their average, not as wherever one happens to fall.
	 * @returns {GroundCover} A new one, the caller's to keep or change.
	 */
	at( spotX, spotY, main, other, otherShare, wet, steep, depth, spacing = 0 ) {

		const cover = GroundCover.mix( main.ground, other.ground, otherShare );
		this._patchy( cover, spotX, spotY, main.patches, f( 1 - otherShare ), spacing );
		if ( otherShare > OtherCounts ) {

			this._patchy( cover, spotX, spotY, other.patches, otherShare, spacing );

		}

		return placed( cover, wet, steep, depth );

	}

	/** The patches a country has, where they fall at a spot. (Changes the cover it is given: the C# makes a new one.) */
	_patchy( cover, spotX, spotY, patches, weight, spacing ) {

		const worn = f( weight * this._in( spotX, spotY, WornSize, patches.worn, 0xE1, spacing ) );
		const shaded = f( weight * this._in( spotX, spotY, ShadedSize, patches.shaded, 0xE2, spacing ) );
		const damp = f( weight * this._in( spotX, spotY, DampSize, patches.damp, 0xE3, spacing ) );
		const stony = f( weight * this._in( spotX, spotY, StonySize, patches.stony, 0xE4, spacing ) );
		const grass = cover.grass, litter = cover.litter, herbs = cover.herbs;
		let soil = cover.soil;

		if ( worn > 0 ) {

			grass.cover = f( grass.cover * f( 1 - f( f( 0.65 ) * worn ) ) );
			grass.living = f( grass.living * f( 1 - f( f( 0.35 ) * worn ) ) );
			litter.thatch = f( litter.thatch * f( 1 - f( f( 0.55 ) * worn ) ) );
			litter.gravel = f( litter.gravel + f( f( f( 0.2 ) * worn ) * ( patches.wornTo === Soil.Crust || patches.wornTo === Soil.SandySoil ? 1 : 0 ) ) );
			herbs.creepers = f( herbs.creepers * f( 1 - worn ) );
			soil = soil.giving( patches.wornTo, f( f( 0.85 ) * worn ) );

		}

		if ( shaded > 0 ) {

			grass.cover = f( grass.cover * f( 1 - f( f( 0.6 ) * shaded ) ) );
			grass.height = f( grass.height * f( 1 - f( f( 0.3 ) * shaded ) ) );
			grass.living = Math.min( f( grass.living + f( 0.25 * shaded ) ), 1 );
			litter.leaves = Math.max( litter.leaves, f( f( 0.8 ) * shaded ) );
			litter.mulch = Math.max( litter.mulch, f( f( 0.3 ) * shaded ) );
			litter.thatch = f( litter.thatch * f( 1 - f( f( 0.4 ) * shaded ) ) );
			herbs.creepers = Math.max( herbs.creepers, f( f( 0.35 ) * shaded ) );
			soil = soil.giving( Soil.Loam, f( 0.5 * shaded ) );

		}

		if ( damp > 0 ) {

			grass.cover = Math.min( f( grass.cover + f( 0.25 * damp ) ), 1 );
			grass.living = Math.min( f( grass.living + f( f( 0.35 ) * damp ) ), 1 );
			litter.thatch = f( litter.thatch * f( 1 - f( f( 0.45 ) * damp ) ) );
			herbs.weeds = Math.min( f( herbs.weeds + f( f( 0.3 ) * damp ) ), 1 );
			herbs.creepers = Math.max( herbs.creepers, f( f( 0.65 ) * damp ) );
			soil = soil.giving( Soil.Loam, f( f( 0.6 ) * damp ) );

		}

		if ( stony > 0 ) {

			grass.cover = f( grass.cover * f( 1 - f( 0.5 * stony ) ) );
			litter.gravel = Math.max( litter.gravel, f( f( 0.8 ) * stony ) );
			litter.stones = Math.max( litter.stones, f( f( 0.45 ) * stony ) );
			litter.thatch = f( litter.thatch * f( 1 - f( f( 0.3 ) * stony ) ) );
			soil = soil.giving( soil.main === Soil.Loam ? Soil.SandySoil : soil.main, f( 0.5 * stony ) );

		}

		cover.soil = soil;
		return cover;

	}

	/** How much a spot is in a patch of a kind that covers so much of the ground, 0 to 1. */
	_in( spotX, spotY, size, share, salt, spacing ) {

		if ( share <= 0 ) {

			return 0;

		}

		// Seen from far enough that a patch is smaller than the spots are apart, only how much of the ground they cover counts.
		const averaged = smooth( f( f( 0.2 ) * size ), f( f( 0.8 ) * size ), spacing );
		if ( averaged >= 1 ) {

			return share;

		}

		// The field is about evenly spread a quarter either side of nothing: so much of it lies above this.
		// Its shapes are pushed about by another, so that no patch is a round blob.
		const above = f( f( 0.7 ) * f( 0.5 - share ) );
		const push = f( f( 0.45 ) * size ), pushSize = f( f( 1.3 ) * size ), seed = this._seed ^ salt;
		const pushedX = f( spotX + f( push * Noise.layered( spotX, spotY, pushSize, 2, seed ^ 0x51 ) ) );
		const pushedY = f( spotY + f( push * Noise.layered( f( spotX + 311 ), f( spotY - 173 ), pushSize, 2, seed ^ 0x52 ) ) );
		const field = Noise.layered( pushedX, pushedY, size, 4, seed );
		const here = smooth( f( above - Edge ), f( above + Edge ), field );
		return f( here + f( f( share - here ) * averaged ) );

	}

}

/** 0.02f: under this much of a second biome its patches are not looked for; and water this deep begins to count. */
const OtherCounts = f( 0.02 ), Deep = f( 0.02 );

/** What the place does to the ground: water near, a steep slope, water over it. (Changes the cover it is given.) */
function placed( cover, wet, steep, depth ) {

	const grass = cover.grass, litter = cover.litter, herbs = cover.herbs;
	let soil = cover.soil;

	// Near water the grass is greener and grows more thickly, less of it lies dead, and the ground does not dry to a cracked crust.
	if ( wet > 0 ) {

		grass.living = Math.min( f( grass.living + f( f( 0.35 ) * wet ) ), 1 );
		grass.cover = Math.min( f( grass.cover + f( f( f( 0.15 ) * wet ) * grass.cover ) ), 1 );
		litter.thatch = Math.max( f( litter.thatch - f( f( 0.35 ) * wet ) ), 0 );
		herbs.creepers = Math.min( f( herbs.creepers + f( f( 0.3 ) * wet ) ), 1 );
		soil = new SoilCover( soil.main, soil.other, soil.otherShare, f( soil.cracks * f( 1 - wet ) ) );

	}

	// On a steep slope the soil does not stay: rock shows, and less grows or lies on it.
	const bare = smooth( f( 0.7 ), 1.25, steep );
	if ( bare > 0 ) {

		grass.cover = f( grass.cover * f( 1 - f( f( 0.85 ) * bare ) ) );
		litter.thatch = f( litter.thatch * f( 1 - f( f( 0.7 ) * bare ) ) );
		litter.leaves = f( litter.leaves * f( 1 - bare ) );
		litter.mulch = f( litter.mulch * f( 1 - bare ) );
		litter.stones = Math.max( litter.stones, f( f( 0.4 ) * bare ) );
		herbs.creepers = f( herbs.creepers * f( 1 - bare ) );
		soil = soil.giving( Soil.Stone, bare );

	}

	// Under water nothing of it grows or lies but stones, and there is no crust.
	if ( depth > Deep ) {

		const over = f( 1 - smooth( Deep, f( 0.15 ), depth ) );
		grass.cover = f( grass.cover * over );
		grass.patchiness = f( grass.patchiness * over );
		grass.tussocks = f( grass.tussocks * over );
		litter.thatch = f( litter.thatch * over );
		litter.leaves = f( litter.leaves * over );
		litter.mulch = f( litter.mulch * over );
		herbs.weeds = f( herbs.weeds * over );
		herbs.creepers = f( herbs.creepers * over );
		soil = new SoilCover( soil.main, soil.other, soil.otherShare, f( soil.cracks * over ) );

	}

	cover.soil = soil;
	return cover;

}

// (The classes a cover is made of, for whoever takes this file as the way in.)
export { Soil, SoilCover, GrassCover, LitterCover, HerbCover, GroundCover };
