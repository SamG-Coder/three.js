// Run from the optimized checkout with a path to the upstream source tree.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

assert.ok( process.argv[ 2 ], 'Supply the baseline checkout.' );
const baseline = await import( pathToFileURL( resolve( process.argv[ 2 ], 'src/Three.Core.js' ) ) );
const current = await import( pathToFileURL( resolve( 'src/Three.Core.js' ) ) );

let seed = 512;

function random() {

	seed = ( Math.imul( seed, 1664525 ) + 1013904223 ) >>> 0;
	return seed / 4294967296;

}

const coordinate = () => random() * 40 - 20;
const vector = () => new current.Vector3( coordinate(), coordinate(), coordinate() );
const tolerance = 1e-11;
let maxSphereError = 0, maxSkinError = 0;

for ( let i = 0; i < 20000; i ++ ) {

	const p = vector(), q = vector(), direction = vector().normalize();
	const box = new current.Box3().setFromPoints( [ p, q ] );
	const matrix = new current.Matrix4().fromArray( Array.from( { length: 16 }, coordinate ) );

	// Three affine inputs for every projective input.
	if ( i % 4 !== 0 ) {

		const e = matrix.elements;
		e[ 3 ] = e[ 7 ] = e[ 11 ] = 0;
		e[ 15 ] = 1;

	}

	const before = new baseline.Box3().copy( box ).applyMatrix4( matrix );
	assert.ok( box.clone().applyMatrix4( matrix ).equals( before ) );
	assert.equal( new current.Ray( p, direction ).distanceSqToPoint( q ), new baseline.Ray( p, direction ).distanceSqToPoint( q ) );

	const a = new current.Sphere( p, 20 * random() );
	const b = new current.Sphere( q, 20 * random() );
	const expected = new baseline.Sphere().copy( a ).union( b );
	const actual = a.clone().union( b );
	const error = Math.max( actual.center.distanceTo( expected.center ), Math.abs( actual.radius - expected.radius ) );
	maxSphereError = Math.max( maxSphereError, error );
	assert.ok( error < tolerance );
	assert.ok( actual.radius + tolerance >= actual.center.distanceTo( p ) + a.radius );
	assert.ok( actual.radius + tolerance >= actual.center.distanceTo( q ) + b.radius );

}

for ( let i = 0; i < 150; i ++ ) {

	const positions = Float32Array.from( { length: 360 }, coordinate );
	const uv = Float32Array.from( { length: 240 }, coordinate );
	const indices = Array.from( { length: 240 }, () => Math.floor( random() * 120 ) );

	const [ a, b ] = [ baseline, current ].map( THREE => {

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute( 'position', new THREE.BufferAttribute( positions, 3 ) );
		geometry.setAttribute( 'uv', new THREE.BufferAttribute( uv, 2 ) );

		if ( i % 3 === 0 ) geometry.setAttribute( 'normal', new THREE.Float16BufferAttribute( new Uint16Array( 360 ), 3 ) );
		if ( i % 3 === 1 ) geometry.setAttribute( 'normal', new THREE.BufferAttribute( new Int16Array( 360 ), 3, true ) );

		if ( i % 2 ) {

			geometry.setIndex( indices );
			geometry.addGroup( 0, 60 );
			geometry.addGroup( 120, 120 );

		}

		geometry.computeBoundingSphere();
		geometry.computeBoundingBox();
		geometry.computeVertexNormals();
		geometry.computeVertexNormals();
		if ( i % 2 ) geometry.computeTangents();

		return geometry;

	} );

	assert.ok( a.boundingBox.equals( b.boundingBox ) && a.boundingSphere.equals( b.boundingSphere ) );
	assert.deepEqual( a.attributes.normal.array, b.attributes.normal.array );
	if ( i % 2 ) assert.deepEqual( a.attributes.tangent.array, b.attributes.tangent.array );

}

const matrices = Array.from( { length: 9 }, () => new current.Matrix4().makeRotationX( coordinate() ).setPosition( vector() ) );
const [ originalSkin, editedSkin ] = [ baseline, current ].map( THREE => {

	const skin = new THREE.SkinnedMesh();
	const bones = matrices.slice( 0, 4 ).map( matrix => {

		const bone = new THREE.Bone();
		bone.matrixWorld.copy( matrix );
		return bone;

	} );

	skin.bind( new THREE.Skeleton( bones, matrices.slice( 4, 8 ) ), matrices[ 8 ] );
	skin.geometry.setAttribute( 'skinIndex', new THREE.Uint16BufferAttribute( [ 0, 1, 2, 3 ], 4 ) );
	skin.geometry.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( [ 0.1, 0.2, 0.3, 0.4 ], 4 ) );

	return skin;

} );

for ( let i = 0; i < 10000; i ++ ) {

	const point = i % 2 ? vector() : new current.Vector4( coordinate(), coordinate(), coordinate(), i % 4 === 0 ? 0 : 1 );
	const a = originalSkin.applyBoneTransform( 0, point.clone() ).toArray();
	const b = editedSkin.applyBoneTransform( 0, point.clone() ).toArray();

	for ( let j = 0; j < a.length; j ++ ) maxSkinError = Math.max( maxSkinError, Math.abs( a[ j ] - b[ j ] ) );

}

assert.ok( maxSkinError < tolerance );
console.log( { boxes: 20000, rays: 20000, spheres: 20000, geometries: 150, boneTransforms: 10000, maxSphereError, maxSkinError } );
