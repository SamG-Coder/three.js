// Generates the 1024^2 noise texture (run once at start-up): four unrelated tiling patterns that
// the lawn map, the wind and the soil are all built from, each at several sizes.
//   R = Perlin fBm, 4 cells per repeat    - broad, soft variation
//   G = Perlin fBm, 16 cells per repeat   - medium variation
//   B = Worley, 32 cells per repeat       - packed round lumps (clods of soil)
//   A = Perlin fBm, 64 cells per repeat   - fine grain
// The Perlin channels have a mean of 0.5.

#include "include/noise_generation.wgsl"

@group(0) @binding(0) var outNoise: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    let texel = vec2i(globalInvocationId.xy);
    let uv = (vec2f(texel) + 0.5) / vec2f(textureDimensions(outNoise));

    let lumps = 0.7 * worleyNoise(uv * 32.0, 32.0) + 0.3 * worleyNoise(uv * 64.0 + 0.37, 64.0);

    textureStore(outNoise, texel, vec4f(
        perlinFbm(uv, 4.0, 6),
        perlinFbm(uv + 0.31, 16.0, 5),
        lumps,
        perlinFbm(uv + 0.67, 64.0, 3)));
}
