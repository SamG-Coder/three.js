// Lays over the scene what someone else has drawn of it: a picture and its depth, the size of the
// scene and as the same camera sees it (three.js draws the trees). Tested against the scene's depth
// and written into it, so that what is in front stays in front. (Not in the original.)
//
// The picture is twice as wide and twice as high as the scene: four of its pixels to one of the
// scene's, and each of the scene's four samples of a pixel takes one of them - so that what is thin
// in it (leaves against the sky) comes out as smooth as the grass does, and holds still from frame
// to frame.

@group(0) @binding(0) var overColour: texture_2d<f32>;
@group(0) @binding(1) var overDepth: texture_depth_2d;

struct FragmentOutput
{
    @location(0) outColour: vec4f,
    @builtin(frag_depth) depth: f32,
};

@fragment
fn main(@builtin(position) fragCoord: vec4f, @builtin(sample_index) sample: u32) -> FragmentOutput
{
    // (The samples of a pixel lie one in each quarter of it: 0 and 1 in the upper two, 2 and 3 in the lower.)
    let at = 2 * vec2i(fragCoord.xy) + vec2i(i32(sample & 1u), i32(sample >> 1u));
    let depth = textureLoad(overDepth, at, 0);
    if (depth >= 1.0)
    {
        discard;   // nothing drawn there
    }

    return FragmentOutput(vec4f(textureLoad(overColour, at, 0).rgb, 1.0), depth);
}
