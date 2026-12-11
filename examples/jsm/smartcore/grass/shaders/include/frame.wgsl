// Per-frame data, set 0 / binding 0, available to every shader.
// Mirrors Rendering/FrameUniforms.cs - keep them in sync, field for field (std140).
// World space is right-handed, +Y up, metres; the ground is the plane y = 0, unless the lawn is
// handed land (land.wgsl).
struct FrameUniforms
{
    viewProjection: mat4x4f,     // world -> the camera's clip space
    sunViewProjection: mat4x4f,  // world -> the shadow map's clip space

    // Camera
    cameraPosition: vec4f,     // xyz = position (m)
    cameraRight: vec4f,        // xyz = right,   w = tan(fovY / 2) * aspect
    cameraUp: vec4f,           // xyz = up,      w = tan(fovY / 2)
    cameraForward: vec4f,      // xyz = forward
    resolution: vec4f,         // xy = size in pixels, zw = 1 / size
    timing: vec4f,             // x = time (s), y = 1 if everything is drawn in full detail (no stand-ins), z = angle one pixel covers (radians),
                               // w = 1 once the swatches of every kind of ground are made (ground.wgsl)

    // Light (how much of it there is comes from the sky's maps, see daylight.wgsl)
    sunDirection: vec4f,       // xyz = unit vector towards the sun
    groundLight: vec4f,        // xy = world position of the middle of the ground-light maps (m), z = 1 / length of their side (1/m),
                               // w = 1 if the lawn is drawn, 0 if only the sky is
    shadow: vec4f,             // x = 1 / shadow map size, y = distance at which shadows start to fade (m), z = where they are gone (m)

    // Wind
    wind: vec4f,               // xy = unit direction the wind blows towards, z = speed (m/s), w = gustiness, 0 to 1
    windDrift: vec4f,          // xy = how far the gusts have travelled (m)

    // Lawn
    lawn: vec4f,               // x = vitality, y = cover, z = patchiness, w = lawn map tile (m)
    growth: vec4f,             // x = blade length (m), y = thatch, z = weeds, w = size of a tuft cell (m)
    detail: vec4f,             // distances from the camera (m): x = where plants start to thin out, y = where the last are gone,
                               //                                z = where thatch starts to thin out, w = where the last is gone

    // Paving
    paved: array<vec4f, 6>,    // the strips of ground the lawn leaves bare (see paving.wgsl), each as xy = unit vector across it,
                               // z = where its middle is along that vector (m), w = half its width (m); all zero where there is none
    patching: vec4f,           // x = how many patches of ground the lawn leaves bare besides; and of the picture of worked ground
                               // (worked.wgsl): y = how far from the camera it is to be believed (m), 0 if nowhere,
                               // z = 1 / the metres it repeats over, w = half a texel of it
    patches: array<vec4f, 64>, // those patches, two entries each: first xy = its middle (m), zw = unit vector along it; then
                               // xy = half its size along that vector and across it (m)

    // The shade of solid things (shared/solid_shade.wgsl)
    shadeToMap: mat4x4f,       // world -> the clip space of its map
    shade: vec4f,              // x = 1 / the map's size in texels, y = metres a texel covers, z = how far it reaches (m),
                               // w = 0 if nothing casts shade
    shadeMiddle: vec4f,        // xy = middle of the ground the map covers (m)

    // The land the lawn grows on (land.wgsl)
    land: vec4f,               // x = 1 if the ground has a shape (land), 0 if it is level lawn; y = samples along a square's side;
                               // z = how many squares; w = the highest the ground stands (m)
    landLevels: array<vec4f, 16>, // each square: xy = its first sample's place in the world's grid at its spacing, z = the spacing (m),
                               // w = 1 if it holds anything

    flatCover: vec4u,          // what covers level ground, packed (land.wgsl): the lawn's settings, or the kind a swatch is made of
    bake: vec4f,               // x = 1 while a swatch is drawn (straight down, without perspective), y = half the side of the square (m)
                             // (Not in the original: z = while a far tile's picture is drawn, which light it is drawn under - 1 a white sun
                             // alone, 2 a white sky alone, 0 the light there is; w = 1 if the pictures shown were drawn so, and the
                             // light is put on as they are shown. daylight.wgsl, far_tiles.wgsl.)

    // The far tiles (Rendering/FarTiles.cs, far_tiles.wgsl)
    capture: vec4f,            // while a far tile's picture is drawn: x = 1, yz = how far off the middle of the view its middle is,
                               // to the right and up (tangents: the picture's view is off-centre), w = how much nearer than it is
                               // everything is drawn, for detail (its pixels are finer than the lawn near's are at that distance).
                               // Otherwise x = 0, and yz are how far the view is moved for an upscaler (the camera's jitter)
    farTiles: vec4f,           // x = where the lawn drawn every frame ends (m), and the far tiles' pictures are shown from;
                               // y = side of the smallest far tile (m), z = how many sizes there are, w = how far the tiles reach (m),
                               // 0 if none is shown. While a picture is drawn: x = its far distance along its view (m)

    // (Not in the original.) The water (backdrop.frag.wgsl)
    water: vec4f,              // x = how fast a stream's water runs where it falls gently (m/s): 0, and water moves with the wind alone;
                               // y = how much of the sky is cloud, 0 to 1: what water mirrors where the sky's picture does not reach;
                               // z = how much of the white of broken water shows, 0 to 1
    waterAbsorbs: vec4f,       // xyz = how quickly it takes each colour out of the light that passes through it (1/m)
    waterBody: vec4f,          // xyz = the colour of the light it scatters back, as a share of the light arriving
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

// How far a spot (m away) counts as, for the detail it is drawn in - which blades are drawn and how
// they are lit: its distance; but in a far tile's picture, as far as it looks on the screen (its
// pixels may be finer than the lawn near's are at that distance).
fn distanceForDetail(distance: f32) -> f32
{
    return select(distance, distance * frame.capture.w, frame.capture.x > 0.5);
}

// (Not in the original.) Where the scene is drawn at half the screen's width, each frame the
// columns the last left out (frame.capture.w: 0 = at the screen's width; 1 or 2 = the even columns,
// or the odd), this is the pixel of the screen that a pixel of the scene is: for whatever is read
// from an image the size of the screen. Never a far tile's picture, nor a swatch.
fn screenCell(fragCoord: vec2f) -> vec2i
{
    let cell = vec2i(fragCoord);
    if (frame.capture.x < 0.5 && frame.bake.x < 0.5 && frame.capture.w > 0.5)
    {
        return vec2i(cell.x * 2 + i32(frame.capture.w) - 1, cell.y);
    }

    return cell;
}
