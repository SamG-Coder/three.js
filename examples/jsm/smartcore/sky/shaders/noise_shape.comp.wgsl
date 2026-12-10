// Generates the 256^3 cloud SHAPE noise (run once at start-up).
//   R   = Perlin-Worley: Perlin's connected, wandering structure with Worley's rounded lumps
//   GBA = Worley fBm at 1x, 2x and 4x the base frequency, used to add billows to R
// After Schneider, "The Real-Time Volumetric Cloudscapes of Horizon Zero Dawn" (2015).

#include "include/common.wgsl"
#include "include/noise_generation.wgsl"

@group(0) @binding(0) var outNoise: texture_storage_3d<rgba8unorm, write>;

// Cells per repeat of the texture. With a 4 km repeat this makes lumps of roughly 350 m, the
// size of the cloudlets in an altocumulus or small-cumulus sky. Many cells per repeat also keep
// the repetition from showing.
const BASE_FREQUENCY: f32 = 12.0;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gl_GlobalInvocationID: vec3u)
{
    let texel = vec3i(gl_GlobalInvocationID);
    let uvw = (vec3f(texel) + 0.5) / vec3f(textureDimensions(outNoise));

    // Billowy Perlin: fold the noise around its midpoint so it has rounded bumps and sharp creases.
    var perlin = 0.5 + 0.5 * perlinFbm(uvw, BASE_FREQUENCY, 7);
    perlin = abs(perlin * 2.0 - 1.0);

    let worleyLow = worleyFbm(uvw, BASE_FREQUENCY);
    let worleyMid = worleyFbm(uvw, BASE_FREQUENCY * 2.0);
    let worleyHigh = worleyFbm(uvw, BASE_FREQUENCY * 4.0);

    let perlinWorley = remap(perlin, 0.0, 1.0, worleyLow, 1.0);

    textureStore(outNoise, texel, vec4f(perlinWorley, worleyLow, worleyMid, worleyHigh));
}
