import { SceneUniforms } from './SceneUniforms.js';

/**
 * How a frame relates to the one before it: the second half of the `FrameUniforms` block in
 * `shaders/include/frame.wgsl`. The path-traced renderer uses it to find where each pixel's
 * cloud was on screen a frame ago, so that it can keep averaging instead of starting from noise.
 *
 * A block is a Float32Array of `TemporalUniforms.Floats` numbers.
 */
export const TemporalUniforms = {

	/** The previous frame's SceneUniforms.CameraPosition. */
	PreviousCameraPosition: 0,

	/** The previous frame's SceneUniforms.CameraRight. */
	PreviousCameraRight: 4,

	/** The previous frame's SceneUniforms.CameraUp. */
	PreviousCameraUp: 8,

	/** The previous frame's SceneUniforms.CameraForward. */
	PreviousCameraForward: 12,

	/** xyz = how far the clouds have moved since the previous frame (m). */
	CloudMotion: 16,

	/** x = weight of this frame in the accumulated image (1 = no usable history), y = frame number. */
	Temporal: 20,

	/** How many floats the block has (6 vec4). */
	Floats: 24,

};

/**
 * The whole per-frame uniform block (group 0, binding 0), shared by every shader.
 * Mirrors `shaders/include/frame.wgsl`: the scene's block, then the temporal one.
 */
export const FrameUniforms = {

	/** Where each half starts, in floats. */
	Scene: 0,
	Temporal: SceneUniforms.Floats,

	Floats: SceneUniforms.Floats + TemporalUniforms.Floats,

	/** Bytes of the block (368). */
	Size: ( SceneUniforms.Floats + TemporalUniforms.Floats ) * 4,

	/**
	 * @param {Float32Array} scene - A SceneUniforms block.
	 * @param {Float32Array} temporal - A TemporalUniforms block.
	 * @return {Float32Array}
	 */
	create( scene, temporal ) {

		const frame = new Float32Array( FrameUniforms.Floats );
		frame.set( scene, FrameUniforms.Scene );
		frame.set( temporal, FrameUniforms.Temporal );
		return frame;

	},

};
