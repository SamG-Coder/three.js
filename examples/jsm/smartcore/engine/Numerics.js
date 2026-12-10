/**
 * What Smart Core uses of System.Numerics, with the same conventions, so that a matrix worked out
 * here is the matrix the C# worked out and can be written into a uniform buffer as it stands.
 *
 * A matrix is a Float32Array(16) in System.Numerics' memory order: M11, M12, M13, M14, M21, ... M44
 * (element Mrc at index (r - 1) * 4 + (c - 1)). Vectors are rows: a point is transformed as
 * v * M, and `multiply( a, b )` is "first a, then b" - `multiply( view, projection )` as the C#
 * writes `View() * Projection(aspect)`. Vectors are plain arrays (or anything indexable);
 * functions return new arrays. Everything is worked out in double precision and kept as float32.
 *
 * No dependency on three.js.
 */

// ---- Where a matrix's elements are (matrix[ M31 ] is the C#'s matrix.M31) ----

export const M11 = 0, M12 = 1, M13 = 2, M14 = 3;
export const M21 = 4, M22 = 5, M23 = 6, M24 = 7;
export const M31 = 8, M32 = 9, M33 = 10, M34 = 11;
export const M41 = 12, M42 = 13, M43 = 14, M44 = 15;

// ---- Vector3 (and what little is used of Vector2 and Vector4) ----

/** a + b, for vectors of any size. */
export function add( a, b ) {

	const result = new Array( a.length );
	for ( let i = 0; i < a.length; i ++ ) result[ i ] = a[ i ] + b[ i ];
	return result;

}

/** a - b, for vectors of any size. */
export function subtract( a, b ) {

	const result = new Array( a.length );
	for ( let i = 0; i < a.length; i ++ ) result[ i ] = a[ i ] - b[ i ];
	return result;

}

/** v * s, for vectors of any size. */
export function scale( v, s ) {

	const result = new Array( v.length );
	for ( let i = 0; i < v.length; i ++ ) result[ i ] = v[ i ] * s;
	return result;

}

/** Vector.Dot, for vectors of any size. */
export function dot( a, b ) {

	let sum = 0;
	for ( let i = 0; i < a.length; i ++ ) sum += a[ i ] * b[ i ];
	return sum;

}

/** Vector3.Cross */
export function cross( a, b ) {

	return [
		a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ],
		a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ],
		a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];

}

/** Vector.Length, for vectors of any size. */
export function length( v ) {

	return Math.sqrt( dot( v, v ) );

}

/** Vector.Distance, for vectors of any size. */
export function distance( a, b ) {

	return length( subtract( a, b ) );

}

/** Vector.Normalize, for vectors of any size (a vector of no length gives NaN, as in C#). */
export function normalize( v ) {

	return scale( v, 1 / length( v ) );

}

/** Vector.Lerp: a + (b - a) * t, for vectors of any size. */
export function lerp( a, b, t ) {

	const result = new Array( a.length );
	for ( let i = 0; i < a.length; i ++ ) result[ i ] = a[ i ] + ( b[ i ] - a[ i ] ) * t;
	return result;

}

// ---- Matrix4x4 ----

/** Matrix4x4.Identity */
export function identity() {

	const m = new Float32Array( 16 );
	m[ M11 ] = m[ M22 ] = m[ M33 ] = m[ M44 ] = 1;
	return m;

}

/**
 * Matrix4x4 operator *: the transform that does `a` first and `b` after it.
 *
 * @param {Float32Array} a
 * @param {Float32Array} b
 * @return {Float32Array}
 */
export function multiply( a, b ) {

	const m = new Float32Array( 16 );

	for ( let row = 0; row < 4; row ++ ) {

		const a0 = a[ row * 4 ], a1 = a[ row * 4 + 1 ], a2 = a[ row * 4 + 2 ], a3 = a[ row * 4 + 3 ];

		for ( let column = 0; column < 4; column ++ ) {

			m[ row * 4 + column ] = a0 * b[ column ] + a1 * b[ 4 + column ] + a2 * b[ 8 + column ] + a3 * b[ 12 + column ];

		}

	}

	return m;

}

/** Matrix4x4.Transpose */
export function transpose( matrix ) {

	const m = new Float32Array( 16 );

	for ( let row = 0; row < 4; row ++ ) {

		for ( let column = 0; column < 4; column ++ ) m[ row * 4 + column ] = matrix[ column * 4 + row ];

	}

	return m;

}

/** Matrix4x4.GetDeterminant */
export function determinant( m ) {

	const a = m[ M11 ], b = m[ M12 ], c = m[ M13 ], d = m[ M14 ];
	const e = m[ M21 ], f = m[ M22 ], g = m[ M23 ], h = m[ M24 ];
	const i = m[ M31 ], j = m[ M32 ], k = m[ M33 ], l = m[ M34 ];
	const mm = m[ M41 ], n = m[ M42 ], o = m[ M43 ], p = m[ M44 ];

	const kp_lo = k * p - l * o;
	const jp_ln = j * p - l * n;
	const jo_kn = j * o - k * n;
	const ip_lm = i * p - l * mm;
	const io_km = i * o - k * mm;
	const in_jm = i * n - j * mm;

	return a * ( f * kp_lo - g * jp_ln + h * jo_kn )
		- b * ( e * kp_lo - g * ip_lm + h * io_km )
		+ c * ( e * jp_ln - f * ip_lm + h * in_jm )
		- d * ( e * jo_kn - f * io_km + g * in_jm );

}

/**
 * Matrix4x4.Invert.
 *
 * @param {Float32Array} m
 * @return {?Float32Array} The inverse, or null where the C# returns false (the matrix cannot be inverted).
 */
export function invert( m ) {

	const a = m[ M11 ], b = m[ M12 ], c = m[ M13 ], d = m[ M14 ];
	const e = m[ M21 ], f = m[ M22 ], g = m[ M23 ], h = m[ M24 ];
	const i = m[ M31 ], j = m[ M32 ], k = m[ M33 ], l = m[ M34 ];
	const mm = m[ M41 ], n = m[ M42 ], o = m[ M43 ], p = m[ M44 ];

	const kp_lo = k * p - l * o;
	const jp_ln = j * p - l * n;
	const jo_kn = j * o - k * n;
	const ip_lm = i * p - l * mm;
	const io_km = i * o - k * mm;
	const in_jm = i * n - j * mm;

	const a11 = + ( f * kp_lo - g * jp_ln + h * jo_kn );
	const a12 = - ( e * kp_lo - g * ip_lm + h * io_km );
	const a13 = + ( e * jp_ln - f * ip_lm + h * in_jm );
	const a14 = - ( e * jo_kn - f * io_km + g * in_jm );

	const det = a * a11 + b * a12 + c * a13 + d * a14;

	if ( Math.abs( det ) < 1.401298464324817e-45 || ! Number.isFinite( det ) ) return null;   // (float.Epsilon)

	const invDet = 1 / det;

	const gp_ho = g * p - h * o;
	const fp_hn = f * p - h * n;
	const fo_gn = f * o - g * n;
	const ep_hm = e * p - h * mm;
	const eo_gm = e * o - g * mm;
	const en_fm = e * n - f * mm;

	const gl_hk = g * l - h * k;
	const fl_hj = f * l - h * j;
	const fk_gj = f * k - g * j;
	const el_hi = e * l - h * i;
	const ek_gi = e * k - g * i;
	const ej_fi = e * j - f * i;

	const result = new Float32Array( 16 );

	result[ M11 ] = a11 * invDet;
	result[ M21 ] = a12 * invDet;
	result[ M31 ] = a13 * invDet;
	result[ M41 ] = a14 * invDet;

	result[ M12 ] = - ( b * kp_lo - c * jp_ln + d * jo_kn ) * invDet;
	result[ M22 ] = + ( a * kp_lo - c * ip_lm + d * io_km ) * invDet;
	result[ M32 ] = - ( a * jp_ln - b * ip_lm + d * in_jm ) * invDet;
	result[ M42 ] = + ( a * jo_kn - b * io_km + c * in_jm ) * invDet;

	result[ M13 ] = + ( b * gp_ho - c * fp_hn + d * fo_gn ) * invDet;
	result[ M23 ] = - ( a * gp_ho - c * ep_hm + d * eo_gm ) * invDet;
	result[ M33 ] = + ( a * fp_hn - b * ep_hm + d * en_fm ) * invDet;
	result[ M43 ] = - ( a * fo_gn - b * eo_gm + c * en_fm ) * invDet;

	result[ M14 ] = - ( b * gl_hk - c * fl_hj + d * fk_gj ) * invDet;
	result[ M24 ] = + ( a * gl_hk - c * el_hi + d * ek_gi ) * invDet;
	result[ M34 ] = - ( a * fl_hj - b * el_hi + d * ej_fi ) * invDet;
	result[ M44 ] = + ( a * fk_gj - b * ek_gi + c * ej_fi ) * invDet;

	return result;

}

/** Matrix4x4.CreateTranslation */
export function createTranslation( position ) {

	const m = identity();
	m[ M41 ] = position[ 0 ];
	m[ M42 ] = position[ 1 ];
	m[ M43 ] = position[ 2 ];
	return m;

}

/** Matrix4x4.CreateScale: one number for every axis, or one for each. */
export function createScale( x, y = x, z = x ) {

	const m = identity();
	m[ M11 ] = x;
	m[ M22 ] = y;
	m[ M33 ] = z;
	return m;

}

/** Matrix4x4.CreateRotationX (radians). */
export function createRotationX( radians ) {

	const c = Math.cos( radians ), s = Math.sin( radians );
	const m = identity();
	m[ M22 ] = c;
	m[ M23 ] = s;
	m[ M32 ] = - s;
	m[ M33 ] = c;
	return m;

}

/** Matrix4x4.CreateRotationY (radians). */
export function createRotationY( radians ) {

	const c = Math.cos( radians ), s = Math.sin( radians );
	const m = identity();
	m[ M11 ] = c;
	m[ M13 ] = - s;
	m[ M31 ] = s;
	m[ M33 ] = c;
	return m;

}

/** Matrix4x4.CreateRotationZ (radians). */
export function createRotationZ( radians ) {

	const c = Math.cos( radians ), s = Math.sin( radians );
	const m = identity();
	m[ M11 ] = c;
	m[ M12 ] = s;
	m[ M21 ] = - s;
	m[ M22 ] = c;
	return m;

}

/**
 * Matrix4x4.CreateLookAt: world space to a right-handed view space looking down -Z.
 *
 * @param {Array<number>} cameraPosition
 * @param {Array<number>} cameraTarget
 * @param {Array<number>} cameraUpVector
 * @return {Float32Array}
 */
export function createLookAt( cameraPosition, cameraTarget, cameraUpVector ) {

	const zaxis = normalize( subtract( cameraPosition, cameraTarget ) );
	const xaxis = normalize( cross( cameraUpVector, zaxis ) );
	const yaxis = cross( zaxis, xaxis );

	const m = new Float32Array( 16 );

	m[ M11 ] = xaxis[ 0 ];
	m[ M12 ] = yaxis[ 0 ];
	m[ M13 ] = zaxis[ 0 ];

	m[ M21 ] = xaxis[ 1 ];
	m[ M22 ] = yaxis[ 1 ];
	m[ M23 ] = zaxis[ 1 ];

	m[ M31 ] = xaxis[ 2 ];
	m[ M32 ] = yaxis[ 2 ];
	m[ M33 ] = zaxis[ 2 ];

	m[ M41 ] = - dot( xaxis, cameraPosition );
	m[ M42 ] = - dot( yaxis, cameraPosition );
	m[ M43 ] = - dot( zaxis, cameraPosition );
	m[ M44 ] = 1;

	return m;

}

/**
 * Matrix4x4.CreatePerspectiveFieldOfView: right-handed view space to clip space with +Y up and
 * depth from 0 (near) to 1 (far).
 *
 * @param {number} fieldOfView - Vertical, in radians.
 * @param {number} aspectRatio - Width divided by height.
 * @param {number} nearPlaneDistance
 * @param {number} farPlaneDistance - May be Infinity.
 * @return {Float32Array}
 */
export function createPerspectiveFieldOfView( fieldOfView, aspectRatio, nearPlaneDistance, farPlaneDistance ) {

	const yScale = 1 / Math.tan( fieldOfView * 0.5 );
	const xScale = yScale / aspectRatio;
	const negFarRange = farPlaneDistance === Infinity ? - 1 : farPlaneDistance / ( nearPlaneDistance - farPlaneDistance );

	const m = new Float32Array( 16 );
	m[ M11 ] = xScale;
	m[ M22 ] = yScale;
	m[ M33 ] = negFarRange;
	m[ M34 ] = - 1;
	m[ M43 ] = nearPlaneDistance * negFarRange;
	return m;

}

/** Matrix4x4.CreatePerspective: by the width and height of the view at the near plane. */
export function createPerspective( width, height, nearPlaneDistance, farPlaneDistance ) {

	const negFarRange = farPlaneDistance === Infinity ? - 1 : farPlaneDistance / ( nearPlaneDistance - farPlaneDistance );

	const m = new Float32Array( 16 );
	m[ M11 ] = 2 * nearPlaneDistance / width;
	m[ M22 ] = 2 * nearPlaneDistance / height;
	m[ M33 ] = negFarRange;
	m[ M34 ] = - 1;
	m[ M43 ] = nearPlaneDistance * negFarRange;
	return m;

}

/** Matrix4x4.CreatePerspectiveOffCenter: by the edges of the view at the near plane. */
export function createPerspectiveOffCenter( left, right, bottom, top, nearPlaneDistance, farPlaneDistance ) {

	const negFarRange = farPlaneDistance === Infinity ? - 1 : farPlaneDistance / ( nearPlaneDistance - farPlaneDistance );

	const m = new Float32Array( 16 );
	m[ M11 ] = 2 * nearPlaneDistance / ( right - left );
	m[ M22 ] = 2 * nearPlaneDistance / ( top - bottom );
	m[ M31 ] = ( left + right ) / ( right - left );
	m[ M32 ] = ( top + bottom ) / ( top - bottom );
	m[ M33 ] = negFarRange;
	m[ M34 ] = - 1;
	m[ M43 ] = nearPlaneDistance * negFarRange;
	return m;

}

/** Matrix4x4.CreateOrthographic: a box of the given width and height round the view's axis, depth from 0 to 1. */
export function createOrthographic( width, height, zNearPlane, zFarPlane ) {

	const range = 1 / ( zNearPlane - zFarPlane );

	const m = new Float32Array( 16 );
	m[ M11 ] = 2 / width;
	m[ M22 ] = 2 / height;
	m[ M33 ] = range;
	m[ M43 ] = range * zNearPlane;
	m[ M44 ] = 1;
	return m;

}

/** Matrix4x4.CreateOrthographicOffCenter: a box by its edges, depth from 0 to 1. */
export function createOrthographicOffCenter( left, right, bottom, top, zNearPlane, zFarPlane ) {

	const reciprocalWidth = 1 / ( right - left );
	const reciprocalHeight = 1 / ( top - bottom );
	const range = 1 / ( zNearPlane - zFarPlane );

	const m = new Float32Array( 16 );
	m[ M11 ] = 2 * reciprocalWidth;
	m[ M22 ] = 2 * reciprocalHeight;
	m[ M33 ] = range;
	m[ M41 ] = - ( left + right ) * reciprocalWidth;
	m[ M42 ] = - ( top + bottom ) * reciprocalHeight;
	m[ M43 ] = range * zNearPlane;
	m[ M44 ] = 1;
	return m;

}

// ---- Vectors through matrices ----

/**
 * Vector4.Transform(Vector4, Matrix4x4): v * M.
 *
 * @param {Array<number>} v - x, y, z, w.
 * @param {Float32Array} m
 * @return {Array<number>} x, y, z, w.
 */
export function transformVector4( v, m ) {

	const x = v[ 0 ], y = v[ 1 ], z = v[ 2 ], w = v[ 3 ];

	return [
		x * m[ M11 ] + y * m[ M21 ] + z * m[ M31 ] + w * m[ M41 ],
		x * m[ M12 ] + y * m[ M22 ] + z * m[ M32 ] + w * m[ M42 ],
		x * m[ M13 ] + y * m[ M23 ] + z * m[ M33 ] + w * m[ M43 ],
		x * m[ M14 ] + y * m[ M24 ] + z * m[ M34 ] + w * m[ M44 ] ];

}

/**
 * Vector4.Transform(Vector3, Matrix4x4): a point (w = 1) through a matrix, all four components -
 * clip space, when the matrix is a view-projection.
 *
 * @param {Array<number>} point - x, y, z.
 * @param {Float32Array} m
 * @return {Array<number>} x, y, z, w.
 */
export function transformPoint4( point, m ) {

	return transformVector4( [ point[ 0 ], point[ 1 ], point[ 2 ], 1 ], m );

}

/**
 * Vector3.Transform(Vector3, Matrix4x4): a point (w = 1) through a matrix, the result's w left out
 * (not divided by).
 *
 * @param {Array<number>} point - x, y, z.
 * @param {Float32Array} m
 * @return {Array<number>} x, y, z.
 */
export function transformPoint( point, m ) {

	const x = point[ 0 ], y = point[ 1 ], z = point[ 2 ];

	return [
		x * m[ M11 ] + y * m[ M21 ] + z * m[ M31 ] + m[ M41 ],
		x * m[ M12 ] + y * m[ M22 ] + z * m[ M32 ] + m[ M42 ],
		x * m[ M13 ] + y * m[ M23 ] + z * m[ M33 ] + m[ M43 ] ];

}

/**
 * Vector3.TransformNormal: a direction (w = 0) through a matrix.
 *
 * @param {Array<number>} normal - x, y, z.
 * @param {Float32Array} m
 * @return {Array<number>} x, y, z.
 */
export function transformNormal( normal, m ) {

	const x = normal[ 0 ], y = normal[ 1 ], z = normal[ 2 ];

	return [
		x * m[ M11 ] + y * m[ M21 ] + z * m[ M31 ],
		x * m[ M12 ] + y * m[ M22 ] + z * m[ M32 ],
		x * m[ M13 ] + y * m[ M23 ] + z * m[ M33 ] ];

}

/**
 * A point through a matrix and divided by w, as the GPU does with a clip-space position:
 * with a view-projection, where on the screen the point is (x and y from -1 to 1, depth from 0 to 1).
 *
 * @param {Array<number>} point - x, y, z.
 * @param {Float32Array} m
 * @return {Array<number>} x / w, y / w, z / w, and w itself (not positive behind the camera).
 */
export function projectPoint( point, m ) {

	const clip = transformPoint4( point, m );
	return [ clip[ 0 ] / clip[ 3 ], clip[ 1 ] / clip[ 3 ], clip[ 2 ] / clip[ 3 ], clip[ 3 ] ];

}
