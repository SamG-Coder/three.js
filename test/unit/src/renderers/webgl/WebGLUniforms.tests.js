import { Matrix2 } from '../../../../../src/math/Matrix2.js';
import { Matrix3 } from '../../../../../src/math/Matrix3.js';
import { Matrix4 } from '../../../../../src/math/Matrix4.js';
import { WebGLUniforms } from '../../../../../src/renderers/webgl/WebGLUniforms.js';

export default QUnit.module( 'Renderers', () => {

	QUnit.module( 'WebGLUniforms', () => {

		QUnit.test( 'matrix uploads preserve the precision of the comparison cache', ( assert ) => {

			const matrices = [ new Matrix2(), new Matrix3(), new Matrix4() ];
			const uploads = [];
			const gl = {
				getProgramParameter: () => matrices.length,
				getActiveUniform: ( program, i ) => ( { name: 'm' + i, type: 0x8b5a + i, size: 1 } ),
				getUniformLocation: ( program, name ) => name,
				uniformMatrix2fv: record,
				uniformMatrix3fv: record,
				uniformMatrix4fv: record
			};

			function record( location, transpose, data ) {

				uploads.push( data.slice() );

			}

			const uniforms = new WebGLUniforms( gl, {} );

			for ( const [ i, matrix ] of matrices.entries() ) {

				matrix.elements[ 0 ] = 1 / 3;
				uniforms.setValue( gl, 'm' + i, matrix );
				uniforms.setValue( gl, 'm' + i, matrix );
				assert.deepEqual( uploads[ i ], new Float32Array( matrix.elements ) );

			}

			assert.strictEqual( uploads.length, matrices.length, 'Unchanged values skip the second upload' );

		} );

	} );

} );
