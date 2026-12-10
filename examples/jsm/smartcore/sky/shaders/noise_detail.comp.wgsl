// Generates the 128^3 cloud DETAIL noise (run once at start-up).
//   R = Perlin fBm     - irregular, cottony turbulence
//   G = Worley fBm     - rounded cells (billows)
//   B = Worley fBm x2  - smaller rounded cells
//   A = wisps          - thin curling filaments: 1 on a filament's axis, 0 away from it
// It is tiled much more densely than the shape noise. RGB fold the smooth cloud shapes into
// ragged, lumpy ones; each of those channels is stretched so that it spans [0, 1] with a mean
// near 0.5, which the cloud shader relies on to add as much cloud as it removes. A draws the
// fibrous fringe around a cloud.

#include "include/common.wgsl"
#include "include/noise_generation.wgsl"

@group(0) @binding(0) var outNoise: texture_storage_3d<rgba8unorm, write>;

const PERLIN_FREQUENCY: f32 = 3.0;
const WORLEY_FREQUENCY: f32 = 4.0;

// Raw Perlin fBm is centred on 0 with most values inside +-0.4.
const PERLIN_GAIN: f32 = 1.3;

// Raw inverted Worley fBm sits in this band (measured), well above 0.5.
const WORLEY_FLOOR: f32 = 0.46;
const WORLEY_CEILING: f32 = 0.82;

// Wisps: cells per repeat, how much flatter than wide they lie, how far they are bent out of
// line (in repeats) and their half-thickness (in units of the noise they are cut from).
const WISP_FREQUENCY: f32 = 6.0;
const WISP_SQUASH: vec3f = vec3f(1.0, 2.0, 1.0);  // whole numbers, so the pattern still tiles
const WISP_BEND: f32 = 0.06;
const WISP_WIDTH: f32 = 0.20;

fn stretchedWorley(uvw: vec3f, frequency: f32) -> f32
{
    return saturate(remap(worleyFbm(uvw, frequency), WORLEY_FLOOR, WORLEY_CEILING, 0.0, 1.0));
}

// A smooth noise field is zero on a set of curved sheets. Two unrelated fields have two sets of
// sheets, and those cross each other along curves; staying close to both zero sets at once
// therefore traces thin filaments through space. Bending the lookup makes them curl.
fn wisps(uvw: vec3f) -> f32
{
    let bend = vec3f(perlinFbm(uvw + vec3f(0.31, 0.11, 0.73), 2.0, 2),
                     perlinFbm(uvw + vec3f(0.67, 0.43, 0.19), 2.0, 2),
                     perlinFbm(uvw + vec3f(0.13, 0.89, 0.47), 2.0, 2));
    let p = (uvw + WISP_BEND * bend) * WISP_SQUASH;

    let sheetA = perlinFbm(p, WISP_FREQUENCY, 2);
    let sheetB = perlinFbm(p + vec3f(0.37, 0.71, 0.19), WISP_FREQUENCY, 2);
    return saturate(1.0 - length(vec2f(sheetA, sheetB)) / WISP_WIDTH);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gl_GlobalInvocationID: vec3u)
{
    let texel = vec3i(gl_GlobalInvocationID);
    let uvw = (vec3f(texel) + 0.5) / vec3f(textureDimensions(outNoise));

    textureStore(outNoise, texel, vec4f(
        saturate(0.5 + PERLIN_GAIN * perlinFbm(uvw, PERLIN_FREQUENCY, 5)),
        stretchedWorley(uvw, WORLEY_FREQUENCY),
        stretchedWorley(uvw, WORLEY_FREQUENCY * 2.0),
        wisps(uvw)));
}
