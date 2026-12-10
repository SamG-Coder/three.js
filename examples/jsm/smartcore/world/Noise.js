// Port of SmartWorld/Generation/Noise.cs.
//
// Every number here is a C# `float` (IEEE single precision). JS numbers are doubles, so every
// single operation is wrapped in Math.fround (`f`), in the order the C# evaluates it: an add,
// subtract, multiply, divide or square root done in double and then rounded to single is exactly
// the single-precision result. Whole numbers are `uint`: Math.imul and `>>> 0`.

const f = Math.fround;

/** MathF.Tau */
export const Tau = f( 6.2831855 );

/** The floats 1.41f and 2.03f. */
const Scaled = f( 1.41 ), Finer = f( 2.03 );

/** float.MaxValue */
export const FloatMax = f( 3.4028234663852886e38 );

// Unit vectors a quarter of a degree and more apart all round, for the slopes at the corners of the grid.
const DirectionsX = new Float32Array( 256 );
const DirectionsY = new Float32Array( 256 );

for ( let n = 0; n < 256; n ++ ) {

	const turn = f( f( f( n + 0.5 ) * Tau ) / 256 );
	DirectionsX[ n ] = Math.cos( turn );   // (MathF.Cos: the double cosine rounded to single)
	DirectionsY[ n ] = Math.sin( turn );

}

// One of the 512 is not the nearest single to the true sine in the published program: its C runtime's
// sinf gives the single next to it (found by printing MathF.Sin for all 256 turns from .NET on
// Windows x64). It is put right here, to the bit - a slope at a corner of the grid counts in every
// noise there is, and without this the land differs in the last place over whole cells of the broadest.
new Uint32Array( DirectionsY.buffer )[ 152 ] = 0xBF10D3CF;   // (the nearest is 0xBF10D3CE)

/** What withSlope() last worked out: the noise, and its change per unit along x and along y (a Vector3 in the C#). */
const slopeOut = { x: 0, y: 0, z: 0 };

/**
 * Noise for making land out of: smooth random fields worked out from where a point is and a
 * seed, with nothing stored. The same point and seed give the same number on any machine and in
 * any order, which is what lets a world be made a piece at a time and still be one world.
 */
export const Noise = {

	/** Scrambles two whole numbers and a seed into one (a uint). */
	hash( x, y, seed ) {

		let h = seed ^ Math.imul( x, 0x9E3779B1 ) ^ Math.imul( y, 0x85EBCA77 );
		h ^= h >>> 15;
		h = Math.imul( h, 0x2C1B3C6D );
		h ^= h >>> 12;
		h = Math.imul( h, 0x297A2D39 );
		h ^= h >>> 15;
		return h >>> 0;

	},

	/** A number from 0 to 1 that belongs to a pair of whole numbers. */
	chance( x, y, seed ) {

		return ( Noise.hash( x, y, seed ) >>> 8 ) / 16777216;   // (exact: 24 bits times a power of two)

	},

	/** Smooth noise, about -1 to 1, one swell to a unit of x or y. */
	at( x, y, seed ) {

		// (WithSlope(x, y, seed).X: the same sums, without the slopes.)
		const fx = Math.floor( x ), fy = Math.floor( y );
		const ix = fx | 0, iy = fy | 0;
		const u = f( x - fx ), v = f( y - fy );
		const a = Noise.hash( ix, iy, seed ) & 255, b = Noise.hash( ix + 1, iy, seed ) & 255;
		const c = Noise.hash( ix, iy + 1, seed ) & 255, d = Noise.hash( ix + 1, iy + 1, seed ) & 255;
		const u1 = f( u - 1 ), v1 = f( v - 1 );
		const va = f( f( DirectionsX[ a ] * u ) + f( DirectionsY[ a ] * v ) ), vb = f( f( DirectionsX[ b ] * u1 ) + f( DirectionsY[ b ] * v ) );
		const vc = f( f( DirectionsX[ c ] * u ) + f( DirectionsY[ c ] * v1 ) ), vd = f( f( DirectionsX[ d ] * u1 ) + f( DirectionsY[ d ] * v1 ) );

		const su = f( f( f( u * u ) * u ) * f( f( u * f( f( u * 6 ) - 15 ) ) + 10 ) );
		const sv = f( f( f( v * v ) * v ) * f( f( v * f( f( v * 6 ) - 15 ) ) + 10 ) );
		const cross = f( f( f( va - vb ) - vc ) + vd );
		const value = f( f( f( va + f( su * f( vb - va ) ) ) + f( sv * f( vc - va ) ) ) + f( f( su * sv ) * cross ) );
		return f( value * Scaled );

	},

	/**
	 * Smooth noise with how fast it changes: x = the noise (about -1 to 1), y and z = its change
	 * per unit along x and along y. The answer is one object used over again: read it before asking again.
	 */
	withSlope( x, y, seed ) {

		const fx = Math.floor( x ), fy = Math.floor( y );
		const ix = fx | 0, iy = fy | 0;
		const u = f( x - fx ), v = f( y - fy );
		const a = Noise.hash( ix, iy, seed ) & 255, b = Noise.hash( ix + 1, iy, seed ) & 255;
		const c = Noise.hash( ix, iy + 1, seed ) & 255, d = Noise.hash( ix + 1, iy + 1, seed ) & 255;
		const gaX = DirectionsX[ a ], gaY = DirectionsY[ a ], gbX = DirectionsX[ b ], gbY = DirectionsY[ b ];
		const gcX = DirectionsX[ c ], gcY = DirectionsY[ c ], gdX = DirectionsX[ d ], gdY = DirectionsY[ d ];
		const u1 = f( u - 1 ), v1 = f( v - 1 );
		const va = f( f( gaX * u ) + f( gaY * v ) ), vb = f( f( gbX * u1 ) + f( gbY * v ) );
		const vc = f( f( gcX * u ) + f( gcY * v1 ) ), vd = f( f( gdX * u1 ) + f( gdY * v1 ) );

		// Eased from corner to corner so that neither the noise nor its slope has a crease at the lines of the grid.
		const su = f( f( f( u * u ) * u ) * f( f( u * f( f( u * 6 ) - 15 ) ) + 10 ) );
		const sv = f( f( f( v * v ) * v ) * f( f( v * f( f( v * 6 ) - 15 ) ) + 10 ) );
		const du = f( f( f( 30 * u ) * u ) * f( f( u * f( u - 2 ) ) + 1 ) );
		const dv = f( f( f( 30 * v ) * v ) * f( f( v * f( v - 2 ) ) + 1 ) );
		const cross = f( f( f( va - vb ) - vc ) + vd );
		const susv = f( su * sv );
		const value = f( f( f( va + f( su * f( vb - va ) ) ) + f( sv * f( vc - va ) ) ) + f( susv * cross ) );
		const dx = f( f( f( f( gaX + f( su * f( gbX - gaX ) ) ) + f( sv * f( gcX - gaX ) ) ) + f( susv * f( f( f( gaX - gbX ) - gcX ) + gdX ) ) ) + f( du * f( f( vb - va ) + f( sv * cross ) ) ) );
		const dy = f( f( f( f( gaY + f( su * f( gbY - gaY ) ) ) + f( sv * f( gcY - gaY ) ) ) + f( susv * f( f( f( gaY - gbY ) - gcY ) + gdY ) ) ) + f( dv * f( f( vc - va ) + f( su * cross ) ) ) );
		slopeOut.x = f( value * Scaled );   // (scaled to reach about -1 and 1)
		slopeOut.y = f( dx * Scaled );
		slopeOut.z = f( dy * Scaled );
		return slopeOut;

	},

	/**
	 * Noise of several sizes laid on one another, each half the size and half the strength of the one before: about -1 to 1.
	 * @param {number} size How far across the largest swells are, in the units of x.
	 */
	layered( x, y, size, layers, seed ) {

		let sum = 0, strength = 1, total = 0, scale = f( 1 / size );
		for ( let layer = 0; layer < layers; layer ++ ) {

			sum = f( sum + f( strength * Noise.at( f( x * scale ), f( y * scale ), seed + Math.imul( layer, 0x9E3779B9 ) | 0 ) ) );
			total = f( total + strength );
			strength = f( strength * 0.5 );
			scale = f( scale * Finer );   // (not quite double: the grids of the layers never line up)

		}

		return f( sum / total );

	},

	/**
	 * Layered noise in which each finer layer is weaker where the ones before it are steep: fine
	 * detail gathers on the heights and the floors and the slopes between run smooth, as water
	 * leaves them. From 0 to about 1. (After Quilez's slope-damped noise.)
	 * @param {number} worn How strongly steepness damps what is laid on it: 0 for plain layered noise.
	 */
	worn( x, y, size, layers, worn, seed ) {

		let sum = 0, strength = 1, total = 0, scale = f( 1 / size );
		let slopeX = 0, slopeY = 0;
		for ( let layer = 0; layer < layers; layer ++ ) {

			const n = Noise.withSlope( f( x * scale ), f( y * scale ), seed + Math.imul( layer, 0x9E3779B9 ) | 0 );
			slopeX = f( slopeX + n.y );
			slopeY = f( slopeY + n.z );
			const steep = f( f( slopeX * slopeX ) + f( slopeY * slopeY ) );
			sum = f( sum + f( f( strength * f( 0.5 + f( 0.5 * n.x ) ) ) / f( 1 + f( worn * steep ) ) ) );
			total = f( total + strength );
			strength = f( strength * 0.5 );
			scale = f( scale * Finer );

		}

		return f( sum / total );

	},

	/** Layered noise folded at its middle, so that its swells meet in sharp crests: ranges of hills. From 0 (the floors) to 1 (the crests). */
	ridged( x, y, size, layers, seed ) {

		let sum = 0, strength = 1, total = 0, scale = f( 1 / size );
		for ( let layer = 0; layer < layers; layer ++ ) {

			const crest = f( 1 - Math.abs( Noise.at( f( x * scale ), f( y * scale ), seed + Math.imul( layer, 0x9E3779B9 ) | 0 ) ) );
			sum = f( sum + f( f( strength * crest ) * crest ) );
			total = f( total + strength );
			strength = f( strength * 0.5 );
			scale = f( scale * Finer );

		}

		return f( sum / total );

	},

	smooth( from, to, x ) {

		let t = f( f( x - from ) / f( to - from ) );
		t = t < 0 ? 0 : t > 1 ? 1 : t;   // Math.Clamp(t, 0f, 1f)
		return f( f( t * t ) * f( 3 - f( 2 * t ) ) );

	},

};

/** Math.Clamp for floats: as the C# does it (something that is not a number stays so). */
export function clamp( value, min, max ) {

	return value < min ? min : value > max ? max : value;

}
