// Draws the lawn map: a top-down, tiling texture that says where the ground holds water, and so
// where plants do well. Every plant looks its own spot up in it, and what covers the ground there
// (include/land.wgsl, Cover) says how much that matters (include/lawn.wgsl, sampleLawn): so the map
// is what turns a field of identical tufts into a lawn with green patches, dead patches and bare
// ground. Each channel is 0.5 on average; the further from it, the more a spot differs.
//   R = moisture: what keeps grass alive
//   G = standing: where plants stand, which is where water has been as well as where it is
//   B = vigour / 2: how tall and full the plants are (0.5 = average)
//   A = wear:     where thatch has built up (high) or feet and wheels have worn it away (low)
// One repeat of the map covers frame.lawn.w metres of ground.

#include "include/frame.wgsl"
#include "include/common.wgsl"

@group(1) @binding(0) var noiseMap: texture_2d<f32>;
@group(1) @binding(32) var noiseMapSampler: sampler;
@group(1) @binding(1) var lawnMap: texture_storage_2d<rgba8unorm, write>;

// The noise hugs 0.5; this stretches it so that it fills [0, 1] more evenly.
const FIELD_CONTRAST: f32 = 2.6;

fn field(value: f32) -> f32
{
    return saturate((value - 0.5) * FIELD_CONTRAST + 0.5);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    let texel = vec2i(globalInvocationId.xy);
    let uv = (vec2f(texel) + 0.5) / vec2f(textureDimensions(lawnMap));

    // Where the ground holds water, at four sizes: from whole corners of the garden down to
    // patches a hand wide. The multipliers must be whole numbers so that the map still tiles.
    // (textureSampleLevel: compute shaders have no implicit derivatives.)
    let broad = textureSampleLevel(noiseMap, noiseMapSampler, uv, 0.0).r;
    let patches = textureSampleLevel(noiseMap, noiseMapSampler, uv * 3.0 + vec2f(0.37, 0.11), 0.0).r;
    let clumps = textureSampleLevel(noiseMap, noiseMapSampler, uv * 4.0 + vec2f(0.83, 0.47), 0.0).g;
    let tufts = textureSampleLevel(noiseMap, noiseMapSampler, uv * 13.0 + vec2f(0.19, 0.91), 0.0).g;
    let hands = textureSampleLevel(noiseMap, noiseMapSampler, uv * 37.0 + vec2f(0.53, 0.29), 0.0).r;
    let moisture = field(broad * 0.20 + patches * 0.20 + clumps * 0.20 + tufts * 0.15 + hands * 0.25);

    // The living grass follows the water; plants stand where water has been, which is nearly but
    // not quite where it is now.
    let history = field(patches * 0.25 + clumps * 0.25 + tufts * 0.25 + hands * 0.25);
    let standing = mix(history, moisture, 0.5);

    let vigour = mix(0.75, 1.25, moisture);

    // Thatch builds up where grass used to grow well, and is missing where feet and wheels have
    // worn the ground bare: its own pattern.
    let wear = field(textureSampleLevel(noiseMap, noiseMapSampler, uv * 2.0 + vec2f(0.61, 0.23), 0.0).r * 0.35
                   + textureSampleLevel(noiseMap, noiseMapSampler, uv * 5.0 + vec2f(0.07, 0.59), 0.0).g * 0.35
                   + textureSampleLevel(noiseMap, noiseMapSampler, uv * 41.0 + vec2f(0.77, 0.13), 0.0).r * 0.30);
    textureStore(lawnMap, texel, vec4f(moisture, standing, vigour * 0.5, wear));
}
