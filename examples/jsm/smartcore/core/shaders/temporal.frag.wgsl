// Gathers the picture over the frames (not in the original, which leaves this to an upscaler).
//
// Each frame the camera is moved a fraction of a pixel, a different one each time, so that over a
// few frames a pixel has looked at all of the ground it covers - as a camera's does in one exposure.
// Here this frame's picture is laid, a little at a time, over what has been gathered: each pixel's
// spot in the scene is found from its depth, and where that spot was in the last frame's view is
// where its gathered colour is taken from. What was gathered is held to the colours this frame has
// round the pixel, so that nothing stays behind where the scene has changed.

struct Temporal
{
    toWorld: mat4x4f,        // this frame's clip space (without the fraction of a pixel) -> the scene, measured from the camera
    toLastClip: mat4x4f,     // the scene, so measured -> the last frame's clip space (without it)
    resolution: vec4f,       // xy = size in pixels, zw = 1 / size
    settings: vec4f,         // x = how much of this frame goes into the result, y = 1 if there is nothing gathered yet,
                             // z = samples per pixel of the scene's depth, w = which columns this frame's picture holds
                             // where it is half as wide as what is gathered (1 the even, 2 the odd); 0 where it is as wide
};

@group(0) @binding(0) var<uniform> temporal: Temporal;
@group(0) @binding(1) var picture: texture_2d<f32>;            // this frame, as the camera made it
@group(0) @binding(2) var gathered: texture_2d<f32>;           // the frames before
@group(0) @binding(34) var gatheredSampler: sampler;
@group(0) @binding(3) var sceneDepth: texture_depth_multisampled_2d;

struct FragmentOutput
{
    @location(0) outColour: vec4f,   // what has been gathered: light, as it is
    @location(1) outShown: vec4f,    // the same, for the screen (written through an sRGB view, which encodes it)
};

fn both(colour: vec3f) -> FragmentOutput
{
    return FragmentOutput(vec4f(colour, 1.0), vec4f(colour, 1.0));
}

// Brightness and two colour differences: what is gathered is held to this frame's colours in these,
// which keeps its hue better than holding red, green and blue each to its own range.
fn toYCoCg(c: vec3f) -> vec3f
{
    return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn fromYCoCg(c: vec3f) -> vec3f
{
    return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

@fragment
fn main(@builtin(position) fragCoord: vec4f, @location(0) inUv: vec2f) -> FragmentOutput
{
    let pixel = vec2i(fragCoord.xy);
    let last = vec2i(temporal.resolution.xy) - 1;
    // (Not in the original.) Where the frame's picture is half as wide as what is gathered, it holds
    // every other column of it - the even ones in one frame, the odd in the next. A pixel of a column
    // it holds is taken from it as it is; one of a column it does not is made up from what was gathered
    // before - the frame before held it - and, for what it is taken for meanwhile, the two to either
    // side of it.
    let weave = i32(temporal.settings.w);
    let sourceLast = vec2i(textureDimensions(picture)) - 1;
    let from_ = min(select(pixel, vec2i(pixel.x >> 1u, pixel.y), weave > 0), sourceLast);
    var now = textureLoad(picture, from_, 0).rgb;
    if (weave > 0 && (pixel.x & 1) != weave - 1)
    {
        let left = clamp(vec2i((pixel.x - 1) >> 1u, pixel.y), vec2i(0), sourceLast);
        let right = clamp(vec2i((pixel.x + 1) >> 1u, pixel.y), vec2i(0), sourceLast);
        now = 0.5 * (textureLoad(picture, left, 0).rgb + textureLoad(picture, right, 0).rgb);
    }

    if (temporal.settings.y > 0.5)
    {
        return both(now);
    }

    // The nearest thing any of the pixels round this one shows: at an edge, what is in front moves the edge.
    var depth = 1.0;
    let samples = i32(temporal.settings.z);
    for (var n = 0; n < 5; n++)
    {
        let at = clamp(from_ + vec2i(select(0, select(-1, 1, n == 2), n == 1 || n == 2), select(0, select(-1, 1, n == 4), n == 3 || n == 4)), vec2i(0), sourceLast);
        for (var s = 0; s < samples; s++)
        {
            depth = min(depth, textureLoad(sceneDepth, at, s));
        }
    }

    // The sky is taken as it is: its clouds drift and change from frame to frame, which nothing here
    // knows of, and gathered over the frames they would trail behind themselves; and it is smooth already.
    if (depth >= 1.0)
    {
        return both(now);
    }

    // Where that spot was in the last frame's view.
    let world = temporal.toWorld * vec4f(inUv * 2.0 - 1.0, depth, 1.0);
    let before = temporal.toLastClip * vec4f(world.xyz / world.w, 1.0);
    let uv = before.xy / before.w * 0.5 + 0.5;
    if (before.w <= 0.0 || any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)))
    {
        return both(now);
    }

    // This frame's colours round the pixel: their mean, and how far they spread.
    var mean = vec3f(0.0);
    var squares = vec3f(0.0);
    for (var y = -1; y <= 1; y++)
    {
        for (var x = -1; x <= 1; x++)
        {
            let c = toYCoCg(textureLoad(picture, clamp(from_ + vec2i(x, y), vec2i(0), sourceLast), 0).rgb);
            mean += c;
            squares += c * c;
        }
    }

    mean /= 9.0;
    let spread = sqrt(max(squares / 9.0 - mean * mean, vec3f(0.0)));
    const HOLD: f32 = 1.25;
    let held = clamp(toYCoCg(textureSampleLevel(gathered, gatheredSampler, uv, 0.0).rgb), mean - HOLD * spread, mean + HOLD * spread);

    // (Where the view has moved far across the screen since the last frame, more of this frame is taken.)
    let moved = length((uv - inUv) * temporal.resolution.xy);
    let share = mix(temporal.settings.x, 0.35, saturate(moved / 24.0));
    return both(mix(fromYCoCg(held), now, share));
}
