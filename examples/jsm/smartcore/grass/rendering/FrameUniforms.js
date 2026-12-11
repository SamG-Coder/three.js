/**
 * The per-frame uniform block (group 0, binding 0), shared by every shader of the lawn. Mirrors
 * shaders/include/frame.wgsl - keep both in sync, field for field (Rendering/FrameUniforms.cs).
 * Only matrices and four-number fields are used, so the layout has no padding.
 *
 * Matrices are kept as System.Numerics keeps them (engine/Numerics.js): they transform row
 * vectors (v * M) and are stored row by row; the shader reads the same sixteen numbers column by
 * column and multiplies M * v. The two cancel out, so the matrices are uploaded exactly as they are.
 */

/** The most squares of land the lawn can be handed (include/frame.wgsl, landLevels). */
export const MostLandLevels = 16;

/** The most strips and patches of ground the lawn can leave bare (Lawn/PavedStrip.cs, PavedPatch.cs). */
export const MostPavedStrips = 6;
export const MostPavedPatches = 32;

/** Where each field starts, in 32-bit words. */
const At = {
	viewProjection: 0,      // world to the camera's clip space
	sunViewProjection: 16,  // world to the shadow map's clip space
	cameraPosition: 32,     // xyz = position (m)
	cameraRight: 36,        // xyz = right, w = tan(fovY / 2) * aspect
	cameraUp: 40,           // xyz = up, w = tan(fovY / 2)
	cameraForward: 44,      // xyz = forward
	resolution: 48,         // xy = size in pixels, zw = 1 / size
	timing: 52,             // x = time (s), y = 1 in full detail, z = angle one pixel covers (radians), w = 1 once the swatches are made
	sunDirection: 56,       // xyz = unit vector towards the sun
	groundLight: 60,        // xy = middle of the ground-light maps (m), z = 1 / length of their side (1/m), w = 1 if the lawn is drawn
	shadow: 64,             // x = 1 / shadow map size, y = distance at which shadows start to fade (m), z = where they are gone (m)
	wind: 68,               // xy = unit direction the wind blows towards, z = speed (m/s), w = gustiness
	windDrift: 72,          // xy = how far the gusts have travelled (m)
	lawn: 76,               // x = vitality, y = cover, z = patchiness, w = lawn map tile (m)
	growth: 80,             // x = blade length (m), y = thatch, z = weeds, w = size of a tuft cell (m)
	detail: 84,             // distances (m): x = where plants start to thin out, y = where the last are gone, z, w = the same for thatch
	paved: 88,              // the strips of ground the lawn leaves bare: 6 x 4
	patching: 112,          // x = how many patches besides; of the picture of worked ground: y = how far it is to be believed (m), z = 1 / the metres it repeats over, w = half a texel of it
	patches: 116,           // those patches, two entries each: 64 x 4
	shadeToMap: 372,        // world to the clip space of the map of the shade of solid things
	shade: 388,             // x = 1 / that map's size in texels, y = metres a texel covers, z = how far it reaches (m), w = 0 if nothing casts shade
	shadeMiddle: 392,       // xy = middle of the ground that map covers (m)
	land: 396,              // x = 1 if the ground has a shape (land); y = samples along a square's side; z = how many squares; w = the highest the ground stands (m)
	landLevels: 400,        // each square: xy = its first sample's place in the world's grid at its spacing, z = the spacing (m), w = 1 if it holds anything: 16 x 4
	flatCover: 464,         // what covers level ground, packed (four whole numbers)
	bake: 468,              // x = 1 while a swatch is drawn, y = half the side of the square drawn (m)
	capture: 472,           // while a far tile's picture is drawn: x = 1, yz = how far off the middle of the view its middle is, w = detail scale; otherwise x = 0, yz = the camera's jitter
	farTiles: 476,          // x = where the lawn drawn every frame ends (m); y = side of the smallest far tile (m), z = how many sizes, w = how far the tiles reach (m), 0 if none is shown
	water: 480,             // (not in the original) x = how fast a stream's water runs (m/s), y = how much of the sky is cloud, z = how much of the white of broken water shows
	waterAbsorbs: 484,      // xyz = how quickly water takes each colour out of the light that passes through it (1/m)
	waterBody: 488,         // xyz = the colour of the light water scatters back, as a share of the light arriving
};

const Words = 492;

export class FrameUniforms {

	static Bytes = Words * 4;
	static At = At;

	constructor() {

		this.buffer = new ArrayBuffer( Words * 4 );
		this.f32 = new Float32Array( this.buffer );
		this.u32 = new Uint32Array( this.buffer );

	}

	/** Everything back to nothing. */
	clear() {

		this.f32.fill( 0 );
		return this;

	}

	/** Sets a field from a list of numbers (a matrix's sixteen, or up to four), from one of them on. */
	set( field, values, index = 0 ) {

		this.f32.set( values, At[ field ] + 4 * index );
		return this;

	}

	/** Sets a four-number field: three from a vector, and the fourth. */
	set3( field, vector, w = 0 ) {

		const at = At[ field ];
		this.f32[ at ] = vector[ 0 ];
		this.f32[ at + 1 ] = vector[ 1 ];
		this.f32[ at + 2 ] = vector[ 2 ];
		this.f32[ at + 3 ] = w;
		return this;

	}

	/** One of a four-number field's numbers. */
	get( field, component = 0 ) {

		return this.f32[ At[ field ] + component ];

	}

	/** The sixteen numbers of a matrix field (a view: not a copy). */
	matrix( field ) {

		return this.f32.subarray( At[ field ], At[ field ] + 16 );

	}

	/** Sets what covers level ground: four whole numbers. */
	setFlatCover( cover ) {

		this.u32.set( cover, At.flatCover );
		return this;

	}

	/** Takes every field from another block. */
	copy( other ) {

		this.f32.set( other.f32 );
		return this;

	}

}
