import { AnimationClip } from '../../../../src/animation/AnimationClip.js';
import { makeClipAdditive } from '../../../../src/animation/AnimationUtils.js';
import { NumberKeyframeTrack } from '../../../../src/animation/tracks/NumberKeyframeTrack.js';
import { VectorKeyframeTrack } from '../../../../src/animation/tracks/VectorKeyframeTrack.js';

export default QUnit.module( 'Animation', () => {

	QUnit.module( 'AnimationUtils', () => {

		QUnit.test( 'makeClipAdditive matches the first track of the same name and type', ( assert ) => {

			const vector = new VectorKeyframeTrack( 'joint', [ 0 ], [ 1, 2, 3 ] );
			const first = new NumberKeyframeTrack( 'joint', [ 0, 1 ], [ 5, 6 ] );
			const duplicate = new NumberKeyframeTrack( 'joint', [ 0 ], [ 9 ] );
			const target = new AnimationClip( 'target', 1, [ vector, first, duplicate ] );
			const reference = new AnimationClip( 'reference', 1, [
				new NumberKeyframeTrack( 'joint', [ 0 ], [ 4 ] ),
				new NumberKeyframeTrack( 'missing', [ 0 ], [ 10 ] )
			] );

			makeClipAdditive( target, 0, reference );

			assert.deepEqual( Array.from( first.values ), [ 1, 2 ] );
			assert.deepEqual( Array.from( duplicate.values ), [ 9 ] );
			assert.deepEqual( Array.from( vector.values ), [ 1, 2, 3 ] );

		} );

	} );

} );
