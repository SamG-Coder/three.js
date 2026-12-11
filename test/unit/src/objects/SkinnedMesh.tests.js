import { Object3D } from '../../../../src/core/Object3D.js';
import { Mesh } from '../../../../src/objects/Mesh.js';
import { SkinnedMesh } from '../../../../src/objects/SkinnedMesh.js';
import { Bone } from '../../../../src/objects/Bone.js';
import { Skeleton } from '../../../../src/objects/Skeleton.js';
import { Float32BufferAttribute } from '../../../../src/core/BufferAttribute.js';
import { Matrix4 } from '../../../../src/math/Matrix4.js';
import { Vector3 } from '../../../../src/math/Vector3.js';
import { Vector4 } from '../../../../src/math/Vector4.js';
import { AttachedBindMode } from '../../../../src/constants.js';

export default QUnit.module( 'Objects', () => {

	QUnit.module( 'SkinnedMesh', () => {

		// INHERITANCE
		QUnit.test( 'Extending', ( assert ) => {

			const skinnedMesh = new SkinnedMesh();

			assert.strictEqual( skinnedMesh instanceof Object3D, true, 'SkinnedMesh extends from Object3D' );
			assert.strictEqual( skinnedMesh instanceof Mesh, true, 'SkinnedMesh extends from Mesh' );

		} );

		// INSTANCING
		QUnit.test( 'Instancing', ( assert ) => {

			const object = new SkinnedMesh();
			assert.ok( object, 'Can instantiate a SkinnedMesh.' );

		} );

		// PROPERTIES
		QUnit.test( 'type', ( assert ) => {

			const object = new SkinnedMesh();
			assert.ok(
				object.type === 'SkinnedMesh',
				'SkinnedMesh.type should be SkinnedMesh'
			);

		} );

		QUnit.test( 'bindMode', ( assert ) => {

			const object = new SkinnedMesh();
			assert.ok(
				object.bindMode === AttachedBindMode,
				'SkinnedMesh.bindMode should be AttachedBindMode'
			);

		} );

		// PUBLIC
		QUnit.test( 'applyBoneTransform respects transform order and direction vectors', ( assert ) => {

			const mesh = new SkinnedMesh();
			const bone = new Bone();
			bone.matrixWorld.makeScale( 2, 3, 4 );
			const inverse = new Matrix4().makeTranslation( - 1, 0, 0 );

			mesh.bind( new Skeleton( [ bone ], [ inverse ] ), new Matrix4() );
			mesh.geometry.setAttribute( 'skinIndex', new Float32BufferAttribute( [ 0, 0, 0, 0 ], 4 ) );
			mesh.geometry.setAttribute( 'skinWeight', new Float32BufferAttribute( [ 1, 0, 0, 0 ], 4 ) );

			const point = mesh.applyBoneTransform( 0, new Vector3( 2, 1, 1 ) );
			const direction = mesh.applyBoneTransform( 0, new Vector4( 2, 1, 1, 0 ) );

			assert.ok( point.equals( new Vector3( 2, 3, 4 ) ) );
			assert.ok( direction.equals( new Vector4( 4, 3, 4, 0 ) ) );

		} );

		QUnit.test( 'isSkinnedMesh', ( assert ) => {

			const object = new SkinnedMesh();
			assert.ok(
				object.isSkinnedMesh,
				'SkinnedMesh.isSkinnedMesh should be true'
			);

		} );

	} );

} );
