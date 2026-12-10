import { SceneUniforms } from './SceneUniforms.js';
import { TemporalUniforms } from './FrameUniforms.js';

/** Frames averaged while the sky or the camera is moving. */
const MovingHistoryLength = 16;

/** Upper limit when nothing moves; beyond this more frames make no visible difference. */
const StillHistoryLength = 4096;

/**
 * Decides how much of the previous frames the path-traced image may keep.
 *
 * A path-traced frame is a noisy estimate; averaging many of them gives a clean picture. While
 * nothing changes (simulation paused, camera still) every frame is another sample of the same
 * sky, so the average simply keeps improving. While clouds or the camera move, old frames go
 * stale, so only the last few are kept: enough to hide the noise, short enough not to smear.
 *
 * (The fast renderer, the only one in the WebGPU port, reads none of this: its picture is whole
 * in one frame. The block is filled all the same, as the shaders' uniform block has it.)
 */
export class TemporalAccumulation {

	constructor() {

		this._previousScene = new Float32Array( SceneUniforms.Floats );
		this._hasPrevious = false;
		this._historyLength = 0;
		this._frameNumber = 0;

	}

	/** Forget everything accumulated so far (the history image is no longer usable). */
	invalidate() {

		this._hasPrevious = false;
		this._historyLength = 0;

	}

	/**
	 * Advances by one frame and returns the temporal uniforms for it.
	 *
	 * @param {Float32Array} scene - The frame about to be drawn (a SceneUniforms block).
	 * @param {Array<number>} cloudMotion - How far the clouds moved since the previous frame, in metres.
	 * @return {Float32Array} A TemporalUniforms block.
	 */
	next( scene, cloudMotion ) {

		if ( ! this._hasPrevious ) {

			this._historyLength = 0;
			this._previousScene.set( scene ); // no previous camera: pretend it has not moved

		} else {

			const still = SceneUniforms.identical( scene, this._previousScene );
			this._historyLength = Math.min( this._historyLength + 1, still ? StillHistoryLength : MovingHistoryLength );

		}

		const previous = this._previousScene;
		const temporal = new Float32Array( TemporalUniforms.Floats );
		temporal.set( previous.subarray( SceneUniforms.CameraPosition, SceneUniforms.CameraPosition + 4 ), TemporalUniforms.PreviousCameraPosition );
		temporal.set( previous.subarray( SceneUniforms.CameraRight, SceneUniforms.CameraRight + 4 ), TemporalUniforms.PreviousCameraRight );
		temporal.set( previous.subarray( SceneUniforms.CameraUp, SceneUniforms.CameraUp + 4 ), TemporalUniforms.PreviousCameraUp );
		temporal.set( previous.subarray( SceneUniforms.CameraForward, SceneUniforms.CameraForward + 4 ), TemporalUniforms.PreviousCameraForward );
		temporal.set( [ cloudMotion[ 0 ], cloudMotion[ 1 ], cloudMotion[ 2 ], 0 ], TemporalUniforms.CloudMotion );

		// A running average over n earlier frames gives the new one a weight of 1 / (n + 1).
		temporal.set( [ 1 / ( this._historyLength + 1 ), this._frameNumber, 0, 0 ], TemporalUniforms.Temporal );

		this._previousScene.set( scene );
		this._hasPrevious = true;
		this._frameNumber = ( this._frameNumber + 1 ) >>> 0;
		return temporal;

	}

}
