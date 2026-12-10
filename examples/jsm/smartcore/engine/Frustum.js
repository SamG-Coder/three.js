/**
 * What a camera can see: the six planes of its view volume, facing inwards (Scene/Frustum.cs).
 * Used to leave out what is certainly out of view before any of it is sent to the GPU.
 */
export class Frustum {

	/**
	 * @param {Float32Array} viewProjection - World to clip space, with depth from 0 to 1, in System.Numerics' order (Numerics.js).
	 */
	constructor( viewProjection ) {

		// With row vectors, clip = v * M, so each clip coordinate is a dot product with a column
		// of M, and "inside" is -w <= x, y <= w and 0 <= z <= w.
		const m = viewProjection;
		const x = [ m[ 0 ], m[ 4 ], m[ 8 ], m[ 12 ] ];
		const y = [ m[ 1 ], m[ 5 ], m[ 9 ], m[ 13 ] ];
		const z = [ m[ 2 ], m[ 6 ], m[ 10 ], m[ 14 ] ];
		const w = [ m[ 3 ], m[ 7 ], m[ 11 ], m[ 15 ] ];

		// Six planes, four numbers each: the normal and the distance.
		this.planes = new Float64Array( 24 );
		const set = ( n, a, sign, b ) => {

			const p = [ a[ 0 ] + sign * b[ 0 ], a[ 1 ] + sign * b[ 1 ], a[ 2 ] + sign * b[ 2 ], a[ 3 ] + sign * b[ 3 ] ];
			const length = Math.hypot( p[ 0 ], p[ 1 ], p[ 2 ] ) || 1;
			for ( let i = 0; i < 4; i ++ ) this.planes[ 4 * n + i ] = p[ i ] / length;

		};

		const none = [ 0, 0, 0, 0 ];
		set( 0, w, 1, x );    // left
		set( 1, w, - 1, x );  // right
		set( 2, w, 1, y );    // bottom
		set( 3, w, - 1, y );  // top
		set( 4, z, 1, none ); // near
		set( 5, w, - 1, z );  // far

	}

	/**
	 * False only if the box is entirely outside one of the planes (a few boxes just outside a corner pass).
	 */
	sees( minX, minY, minZ, maxX, maxY, maxZ ) {

		const planes = this.planes;

		for ( let n = 0; n < 24; n += 4 ) {

			// The corner of the box furthest along the plane's normal.
			const a = planes[ n ], b = planes[ n + 1 ], c = planes[ n + 2 ];
			const distance = a * ( a >= 0 ? maxX : minX ) + b * ( b >= 0 ? maxY : minY ) + c * ( c >= 0 ? maxZ : minZ ) + planes[ n + 3 ];
			if ( distance < 0 ) return false;

		}

		return true;

	}

}
