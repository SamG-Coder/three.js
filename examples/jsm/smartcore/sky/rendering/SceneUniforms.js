import { AreaSize } from './passes/GroundLightPass.js';

/**
 * What the sky looks like right now: the first half of the `FrameUniforms` block in
 * `shaders/include/frame.wgsl` - keep both in sync, field for field. Only vec4 fields are used,
 * so the layout here and the shader's agree without padding surprises.
 *
 * Two frames with identical scene uniforms show exactly the same sky, which is how the renderer
 * knows it may keep refining the image instead of starting over (see TemporalAccumulation).
 *
 * A block is a Float32Array of `SceneUniforms.Floats` numbers; the offsets below say where each
 * field starts.
 */
export const SceneUniforms = {

	// ---- Camera ----

	/** xyz = position (m). */
	CameraPosition: 0,

	/** xyz = right, w = tan(fovY / 2) * aspect. */
	CameraRight: 4,

	/** xyz = up, w = tan(fovY / 2). */
	CameraUp: 8,

	/** xyz = forward. */
	CameraForward: 12,

	/** xy = size in pixels, zw = 1 / size. */
	Resolution: 16,

	/** x = simulation time (s). */
	Timing: 20,

	// ---- Sun ----

	/** xyz = unit vector towards the sun. */
	SunDirection: 24,

	/** rgb = sunlight above the atmosphere. */
	SunIlluminance: 28,

	// ---- Main cloud layer ----

	/** x = base altitude (m), y = top altitude (m), z = extinction at full density (1/m), w = erosion strength. */
	CloudLayer: 32,

	/** x = shape noise tile (m), y = detail noise tile (m), z = detail distortion (m). */
	CloudNoise: 36,

	/** xyz = offset of the shape noise (m). */
	ShapeDrift: 40,

	/** xyz = offset of the detail noise (m). */
	DetailDrift: 44,

	// ---- Weather map ----

	/** x = coverage, y = cloud type, z = map tile (m). */
	Weather: 48,

	/** xy = offset of coverage field A, zw = offset of coverage field B (in map tiles). */
	CoverageDrift: 52,

	// ---- High cloud layer ----

	/** x = altitude (m), y = cirrus amount, z = ripple amount, w = pattern tile (m). */
	HighClouds: 56,

	/** xy = offset of the high cloud pattern (m). */
	HighDrift: 60,

	// ---- Ground light maps ----

	/** xy = world position of the maps' centre (m), z = length of their side (m). */
	GroundLight: 64,

	/** How many floats the block has (17 vec4). */
	Floats: 68,

	/**
	 * @param {Camera} camera
	 * @param {Sun} sun
	 * @param {WeatherSystem} weather
	 * @param {number} simulationTime
	 * @param {number} width
	 * @param {number} height
	 * @param {Array<number>} groundLightCentre - World position (x, z) the ground light maps are centred on.
	 * @return {Float32Array}
	 */
	create( camera, sun, weather, simulationTime, width, height, groundLightCentre ) {

		const clouds = weather.settings;
		const tanHalfFov = Math.tan( camera.fovY * 0.5 );
		const aspect = width / height;

		const scene = new Float32Array( SceneUniforms.Floats );
		const set = ( at, x = 0, y = 0, z = 0, w = 0 ) => {

			scene[ at ] = x;
			scene[ at + 1 ] = y;
			scene[ at + 2 ] = z;
			scene[ at + 3 ] = w;

		};

		set( SceneUniforms.CameraPosition, ...camera.position, 0 );
		set( SceneUniforms.CameraRight, ...camera.right, tanHalfFov * aspect );
		set( SceneUniforms.CameraUp, ...camera.up, tanHalfFov );
		set( SceneUniforms.CameraForward, ...camera.forward, 0 );
		set( SceneUniforms.Resolution, width, height, 1 / width, 1 / height );
		set( SceneUniforms.Timing, simulationTime, 0, 0, 0 );

		set( SceneUniforms.SunDirection, ...sun.direction, 0 );
		set( SceneUniforms.SunIlluminance, ...sun.illuminance, 0 );

		set( SceneUniforms.CloudLayer, clouds.baseAltitude, clouds.topAltitude, clouds.density, clouds.erosion );
		set( SceneUniforms.CloudNoise, clouds.shapeTile, clouds.detailTile, clouds.detailDistortion, 0 );
		set( SceneUniforms.ShapeDrift, ...weather.shapeDrift, 0 );
		set( SceneUniforms.DetailDrift, ...weather.detailDrift, 0 );

		set( SceneUniforms.Weather, clouds.coverage, clouds.cloudType, clouds.weatherTile, clouds.overcast ?? 0 );
		set( SceneUniforms.CoverageDrift, weather.coverageDriftA[ 0 ], weather.coverageDriftA[ 1 ], weather.coverageDriftB[ 0 ], weather.coverageDriftB[ 1 ] );

		set( SceneUniforms.HighClouds, clouds.highAltitude, clouds.cirrusAmount, clouds.rippleAmount, clouds.highTile );
		set( SceneUniforms.HighDrift, weather.highDrift[ 0 ], weather.highDrift[ 1 ], 0, 0 );

		set( SceneUniforms.GroundLight, groundLightCentre[ 0 ], groundLightCentre[ 1 ], AreaSize, clouds.glow ?? 0.25 );

		return scene;

	},

	/** True if both describe exactly the same sky, bit for bit. */
	identical( a, b ) {

		const bytesA = new Uint32Array( a.buffer, a.byteOffset, a.length );
		const bytesB = new Uint32Array( b.buffer, b.byteOffset, b.length );

		for ( let i = 0; i < bytesA.length; i ++ ) {

			if ( bytesA[ i ] !== bytesB[ i ] ) return false;

		}

		return true;

	},

};
