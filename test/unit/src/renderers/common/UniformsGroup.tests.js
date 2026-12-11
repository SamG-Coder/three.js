import UniformsGroup from '../../../../../src/renderers/common/UniformsGroup.js';
import { Matrix4Uniform } from '../../../../../src/renderers/common/Uniform.js';
import { Matrix4 } from '../../../../../src/math/Matrix4.js';

export default QUnit.module( 'Renderers', () => {

	QUnit.module( 'Common', () => {

		QUnit.test( 'UniformsGroup tracks changed matrices once per upload and per clone', ( assert ) => {

			const group = new UniformsGroup( 'transforms' );
			const matrix = new Matrix4().makeRotationX( 0.7 );
			group.addUniform( new Matrix4Uniform( 'first', new Matrix4() ) );
			group.addUniform( new Matrix4Uniform( 'second', matrix ) );

			assert.ok( group.update() );
			assert.notOk( group.update(), 'Comparisons retain full precision' );
			matrix.elements[ 12 ] = 1;
			group.update();
			assert.strictEqual( group.updateRanges.length, 2, 'No duplicate range' );
			assert.deepEqual( group.buffer.slice( 16 ), new Float32Array( matrix.elements ) );

			const clone = group.clone();
			assert.strictEqual( clone.updateRanges.length, 0 );
			clone.update();
			assert.notStrictEqual( clone.updateRanges[ 1 ], group.updateRanges[ 1 ] );

			group.clearUpdateRanges();
			matrix.elements[ 12 ] = 2;
			group.update();
			assert.strictEqual( group.updateRanges.length, 1 );
			assert.strictEqual( group.updateRanges[ 0 ].start, 16 );
			assert.strictEqual( group.updateRanges[ 0 ].count, 16 );
			assert.strictEqual( clone.updateRanges.length, 2 );

		} );

	} );

} );
