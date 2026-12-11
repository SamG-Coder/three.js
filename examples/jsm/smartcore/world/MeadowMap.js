// (Not in the original, which has the level plane and the land made from a seed.) A third map: a wet
// meadow in the rains, with a shallow stream winding across it - a floodplain a few hundred metres
// wide, almost level, between low green hills. The stream runs east, falling a little all the way;
// it is a few metres wide and a few hands deep, runs shallow and quick over stones every so often
// and slow through the bends between.

import { Biome, BiomeMix } from './Biome.js';
import { Noise } from './Noise.js';
import { GroundPoint, WorldMap } from './WorldMap.js';

/** The height of the stream's surface where x is nothing (m), and how much it falls for a metre east in its pools. */
const Level = 40, Fall = 0.0035;

/** Its shallows: one to so many metres east, and how much more the water drops over each (m). */
const ShallowsEvery = 47, ShallowsDrop = 0.2;

/** How far from the water its surface is still told of: the banks (m). */
const BankTold = 6;

/** What is worked out about a spot. */
class Spot {

	constructor() {

		this.height = 0;     // the ground (m)
		this.surface = 0;    // the stream's surface beside it (m)
		this.under = false;  // under water
		this.away = 0;       // how far outside the water's edge (m): less than nothing in the stream
		this.dry = 0;        // how much drier and rougher the country is than the meadow, 0 to 1

	}

}

const smooth = ( from, to, x ) => {

	const t = Math.min( Math.max( ( x - from ) / ( to - from ), 0 ), 1 );
	return t * t * ( 3 - 2 * t );

};

export class MeadowMap extends WorldMap {

	/** @param {number} seed The number the meadow is made from: another stream for each. */
	constructor( seed = 1 ) {

		super();
		this.seed = seed | 0;
		const turn = n => 6.2831855 * Noise.chance( n, 77, this.seed );
		this._turns = [ turn( 1 ), turn( 2 ), turn( 3 ), turn( 4 ), turn( 5 ) ];
		this._spot = new Spot();

	}

	get name() {

		return 'Meadow';

	}

	/** Where to stand to begin with: on the bank, at the outside of a bend. */
	findLand() {

		let best = 0, most = - 1;
		for ( let x = - 60; x <= 60; x += 1 ) {

			const bend = Math.abs( this._slope( x + 9 ) - this._slope( x - 9 ) );
			if ( bend > most ) { most = bend; best = x; }

		}

		const side = this._slope( best + 9 ) > this._slope( best - 9 ) ? - 1 : 1;
		return { x: best, y: this._middle( best ) + side * ( this._halfWidth( best ) + 4 ) };

	}

	/** The middle of the stream: how far south it is, so far east. */
	_middle( x ) {

		const t = this._turns;
		return 15 * Math.sin( x / 13 + t[ 0 ] ) + 7 * Math.sin( x / 29 + t[ 1 ] ) + 24 * Math.sin( x / 97 + t[ 2 ] );

	}

	_slope( x ) {

		const t = this._turns;
		return 15 / 13 * Math.cos( x / 13 + t[ 0 ] ) + 7 / 29 * Math.cos( x / 29 + t[ 1 ] ) + 24 / 97 * Math.cos( x / 97 + t[ 2 ] );

	}

	/** Half its width there (m): wider in its pools. */
	_halfWidth( x ) {

		return 2.1 + 0.7 * Math.sin( x / 17 + this._turns[ 3 ] ) + 0.35 * Math.sin( x / 5.3 + this._turns[ 4 ] );

	}

	/** How much it runs over shallows there: 0 in a pool, 1 in the middle of the shallows. */
	_shallows( x ) {

		const round = 6.2831855 * x / ShallowsEvery + this._turns[ 4 ];
		const half = 0.5 - 0.5 * Math.cos( round );
		return half * half;

	}

	/** The height of its surface there (m). */
	_surface( x ) {

		// (It falls most where the shallows are: the slope of this is ( 1 - cos )^2, as _shallows is.)
		const round = 6.2831855 * x / ShallowsEvery + this._turns[ 4 ];
		return Level - Fall * x - ShallowsDrop / 6.2831855 * ( round - 4 / 3 * Math.sin( round ) + 1 / 6 * Math.sin( 2 * round ) );

	}

	/** The place along the stream's middle that is nearest a spot: how far east it is. */
	_nearest( px, pz ) {

		// (The best of a few places either side, then brought in closer.)
		let best = px, least = Infinity;
		for ( let n = - 4; n <= 4; n ++ ) {

			const x = px + n * 7, dz = this._middle( x ) - pz, d = ( x - px ) * ( x - px ) + dz * dz;
			if ( d < least ) { least = d; best = x; }

		}

		let step = 3.5;
		for ( let n = 0; n < 12; n ++ ) {

			const a = best - step, b = best + step;
			const da = ( a - px ) * ( a - px ) + ( this._middle( a ) - pz ) ** 2, db = ( b - px ) * ( b - px ) + ( this._middle( b ) - pz ) ** 2;
			if ( da < least ) { least = da; best = a; } else if ( db < least ) { least = db; best = b; } else step *= 0.5;

		}

		for ( let n = 0; n < 3; n ++ ) {

			const dz = this._middle( best ) - pz, slope = this._slope( best );
			best -= Math.min( Math.max( ( ( best - px ) + dz * slope ) / ( 1 + slope * slope ), - 0.5 ), 0.5 );

		}

		return best;

	}

	/** Works out a spot. */
	_at( px, pz, spot ) {

		const seed = this.seed;
		const x = this._nearest( px, pz );
		const across = Math.hypot( x - px, this._middle( x ) - pz );
		const half = this._halfWidth( x );
		const away = across - half;

		// The water beside the spot is as high as the stream is where it is nearest - or, a few paces from it, as it
		// is due south or north: inside a bend two reaches are as near as each other, and the ground would step
		// between them.
		const along = x + ( px - x ) * smooth( 1, 7, away );
		const surface = this._surface( along );
		spot.surface = surface;
		spot.away = away;

		if ( away < 0 ) {

			// The bed: a shallow dish, shallower and stony where the water runs quick.
			const shallows = this._shallows( x );
			const deepest = ( 0.42 + 0.12 * Noise.at( x / 23, 0.5, seed ^ 0x31 ) ) * ( 1 - 0.55 * shallows );   // (never so shallow that grass stands in it)
			const dish = Math.pow( Math.max( 1 - ( across / half ) ** 2, 0 ), 0.4 );   // (its banks cut steep: the water is a hand deep a hand from its edge)
			const stones = shallows * ( 0.05 * Noise.layered( px, pz, 0.9, 2, seed ^ 0x32 ) + 0.02 );
			spot.height = surface - Math.max( deepest * dish - Math.max( stones, 0 ) * dish, 0.004 * dish );
			spot.under = spot.height < surface;
			spot.dry = 0;
			return spot;

		}

		// The bank: a step out of the water, a hand high, and the meadow rising from it hardly at all.
		const bank = 0.09 * ( 1 - Math.exp( - away / 0.22 ) ) + 0.3 * ( 1 - Math.exp( - away / 14 ) );

		// The meadow is not flat: hummocks a pace across, swells of ten and of a hundred.
		const rough = smooth( 0, 1.2, away );
		const hummocks = rough * ( 0.035 * ( 0.5 + 0.5 * Noise.layered( px, pz, 1.7, 2, seed ^ 0x41 ) ) + 0.14 * ( 0.5 + 0.5 * Noise.layered( px, pz, 14, 3, seed ^ 0x42 ) ) );
		const swells = smooth( 4, 70, away ) * 2.6 * ( 0.5 + 0.5 * Noise.layered( px, pz, 160, 4, seed ^ 0x43 ) );

		// And beyond it the hills: low, rounded, a few hundred metres off and more.
		const hilly = smooth( 120, 900, away + 90 * Noise.layered( px, pz, 420, 3, seed ^ 0x44 ) );
		const hills = hilly * ( 16 + 70 * Math.pow( 0.5 + 0.5 * Noise.layered( px, pz, 1300, 5, seed ^ 0x45 ), 1.6 ) + 9 * Noise.layered( px, pz, 240, 4, seed ^ 0x46 ) );

		spot.height = surface + bank + hummocks + swells + Math.max( hills, 0 );
		spot.under = false;
		spot.dry = smooth( 0.15, 0.7, hilly );
		return spot;

	}

	heightAt( spot ) {

		return this._at( spot.x, spot.y, this._spot ).height;

	}

	at( spot ) {

		const here = this._at( spot.x, spot.y, this._spot );
		const point = new GroundPoint( here.height, here.under ? here.surface : - Infinity, 25, 1900,
			new BiomeMix( Biome.WetMeadow, Biome.Marsh, 0.5 * here.dry ), 1 - smooth( 0, 30, here.away ) );
		point.level = here.away < BankTold ? here.surface : - Infinity;
		return point;

	}

	fill( tile ) {

		const across = tile.across, spot = this._spot;
		for ( let row = 0; row < across; row ++ ) {

			const z = tile.spotY( row );
			for ( let column = 0; column < across; column ++ ) {

				const here = this._at( tile.spotX( column ), z, spot ), at = column + row * across;
				tile.height[ at ] = here.height;
				tile.water[ at ] = here.under ? here.surface : - Infinity;
				tile.level[ at ] = here.away < BankTold ? here.surface : - Infinity;
				tile.biome[ at ] = Biome.WetMeadow.number;
				tile.other[ at ] = Biome.Marsh.number;
				tile.otherShare[ at ] = Math.round( 127 * here.dry );
				tile.wet[ at ] = Math.round( 255 * ( 1 - smooth( 0, 30, here.away ) ) );

			}

		}

	}

}
