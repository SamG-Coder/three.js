import { M22, M31, M32, createLookAt, createPerspectiveFieldOfView, cross, multiply } from './Numerics.js';

const DegreesToRadians = Math.PI / 180;

/**
 * Free camera. World space is right-handed, +Y up, units are metres.
 * Yaw 0 looks down -Z (north) and increases towards +X (east); pitch is positive looking up.
 */
export class Camera {

	/** Nearest and furthest distance (m) the camera can see. */
	static NearPlane = 0.02;

	/** Nearest and furthest distance (m) the camera can see. */
	static FarPlane = 2000;

	constructor() {

		/** Eye position; the default is a standing person's eye height. */
		this.position = [ 0, 1.7, 0 ];

		/** Radians. */
		this.yaw = 0;

		/** Radians. */
		this.pitch = 0;

		/** Vertical field of view in radians. The default matches a phone's wide lens. */
		this.fovY = 70 * DegreesToRadians;

		/** Multiplier applied to scene radiance before tone mapping. */
		this.exposure = 1;

		/** (Not in the original.) How vivid the picture is made, as a phone's camera makes a dull day: 0 = as it is. */
		this.vivid = 0;

		/**
		 * How far the picture is moved on the screen this frame, in clip space (2 is the width or height
		 * of the screen; +y down): a fraction of a pixel, different each frame, for an upscaler that
		 * gathers detail across frames. Zero otherwise. The renderer sets it while it draws the scene and
		 * clears it after, so that whatever else asks the camera (the interface, aiming) sees it still.
		 */
		this.jitter = [ 0, 0 ];

	}

	get forward() {

		return [
			Math.sin( this.yaw ) * Math.cos( this.pitch ),
			Math.sin( this.pitch ),
			- Math.cos( this.yaw ) * Math.cos( this.pitch ) ];

	}

	/** Always level, and well defined even when looking straight up or down. */
	get right() {

		return [ Math.cos( this.yaw ), 0, Math.sin( this.yaw ) ];

	}

	get up() {

		return cross( this.right, this.forward );

	}

	/**
	 * World space to Vulkan clip space (+Y down, depth 0 to 1). Every renderer that draws into the
	 * same depth buffer has to use this one matrix, or their depths would not agree.
	 * (The vertex shaders of the port turn clip space's y over for WebGPU as their last step.)
	 *
	 * @param {number} aspect - Width of the picture divided by its height.
	 * @return {Float32Array} In System.Numerics' order (Numerics.js).
	 */
	viewProjection( aspect ) {

		return multiply( this.view(), this.projection( aspect ) );

	}

	/** World space to the camera's view space (right-handed, looking down -Z). */
	view() {

		const position = this.position;
		const forward = this.forward;
		return createLookAt( position, [ position[ 0 ] + forward[ 0 ], position[ 1 ] + forward[ 1 ], position[ 2 ] + forward[ 2 ] ], this.up );

	}

	/** The camera's view space to Vulkan clip space (+Y down, depth 0 to 1), moved by `jitter`. */
	projection( aspect ) {

		const projection = this.unjittered( aspect );

		// Clip x and y gain z times these, and w is -z: the picture moves by the jitter.
		projection[ M31 ] = - this.jitter[ 0 ];
		projection[ M32 ] = - this.jitter[ 1 ];
		return projection;

	}

	/** The camera's view space to Vulkan clip space, without `jitter`. */
	unjittered( aspect ) {

		const projection = createPerspectiveFieldOfView( this.fovY, aspect, Camera.NearPlane, Camera.FarPlane );
		projection[ M22 ] = - projection[ M22 ]; // Vulkan's clip space has +Y pointing down
		return projection;

	}

}
