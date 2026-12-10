// Generates the 512^2 PLANAR noise (run once at start-up): four unrelated 2D patterns used by
// the weather map and the high cloud layer.
//   R = Perlin fBm, 4 cells per repeat   - broad, soft variation
//   G = Worley, 32 cells per repeat      - many small packed cells (ripples)
//   B = Perlin fBm, 16 cells per repeat  - fine variation (fibres)
//   A = Perlin fBm, 2 cells per repeat   - very broad variation (regions)
// Perlin channels are remapped so that 0.5 is the mean.

#include "include/common.wgsl"
#include "include/noise_generation.wgsl"

@group(0) @binding(0) var outNoise: texture_storage_2d<rgba8unorm, write>;

// Each channel is a different slice through 3D noise so the patterns are independent.
fn perlinSlice(uv: vec2f, slice: f32, frequency: f32, octaves: i32) -> f32
{
    return saturate(0.5 + 0.5 * perlinFbm(vec3f(uv, slice), frequency, octaves));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gl_GlobalInvocationID: vec3u)
{
    let texel = vec2i(gl_GlobalInvocationID.xy);
    let uv = (vec2f(texel) + 0.5) / vec2f(textureDimensions(outNoise));

    let cellPoint = vec3f(uv, 0.37);
    let cells = saturate(0.7 * worleyNoise(cellPoint * 32.0, 32.0) + 0.3 * worleyNoise(cellPoint * 64.0, 64.0));

    textureStore(outNoise, texel, vec4f(
        perlinSlice(uv, 0.13, 4.0, 6),
        cells,
        perlinSlice(uv, 0.61, 16.0, 5),
        perlinSlice(uv, 0.83, 2.0, 5)));
}
