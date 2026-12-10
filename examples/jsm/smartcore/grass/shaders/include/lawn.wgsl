#include "frame.wgsl"
#include "land.wgsl"

// The textures every plant and the ground are made from. Set 1, shared by all passes.
//   lawnMap  - where the ground holds water, and so where plants do well (drawn by lawn_map.comp,
//              which also describes the channels)
//   noiseMap - tiling noise (drawn once by noise.comp, which describes the channels)
@group(1) @binding(0) var lawnMap: texture_2d<f32>;
@group(1) @binding(32) var lawnMapSampler: sampler;
@group(1) @binding(1) var noiseMap: texture_2d<f32>;
@group(1) @binding(33) var noiseMapSampler: sampler;

// The swatches: each kind of ground drawn from straight above in full detail, made to repeat, a
// layer each, with mip levels (Rendering/GroundSwatches.cs; ground.wgsl, swatchDetail).
@group(1) @binding(6) var groundSwatches: texture_2d_array<f32>;
@group(1) @binding(38) var groundSwatchesSampler: sampler;

// How much larger the second, turned lookup of the lawn map is than the first (sampleLawn).
const LAWN_MAP_SECOND: f32 = 1.618;

// The state of the lawn at one spot.
struct Lawn
{
    vitality: f32,  // 0 = everything dead and dry, 1 = everything alive
    cover: f32,     // 0 = bare ground, 1 = a plant on every bit of it
    vigour: f32,    // how tall and full the plants are, around 1
    thatch: f32,    // 0 = clean soil, 1 = a thick mat of dead grass lying on it
    soil: vec3f,    // the colour of the bare ground (soils.wgsl)
};

// The lawn at a spot: what covers the ground there, as a whole, made uneven by the lawn map - green
// where the ground holds water, dead where it does not, bare where feet have worn it.
// 'xz' in metres. (textureSampleLevel: vertex shaders have no implicit derivatives.)
fn sampleLawn(xz: vec2f, cover: Cover) -> Lawn
{
    // The map repeats; two lookups of it, one turned and larger, do not repeat together for kilometres.
    // Taken together they are about as uneven as one: the sum of two differences from the middle,
    // divided by the square root of two.
    let turned = vec2f(0.8090 * xz.x - 0.5878 * xz.y, 0.5878 * xz.x + 0.8090 * xz.y) / (LAWN_MAP_SECOND * frame.lawn.w);
    let map = 0.5 + 0.7071 * (textureSampleLevel(lawnMap, lawnMapSampler, xz / frame.lawn.w, 0.0) + textureSampleLevel(lawnMap, lawnMapSampler, turned + vec2f(0.31, 0.67), 0.0) - 1.0);
    let spread = 2.0 * cover.grass.patchiness;
    return Lawn(
        saturate(cover.grass.living + (map.r - 0.5) * spread),
        saturate(cover.grass.cover + (map.g - 0.5) * spread),
        map.b * 2.0,
        saturate(cover.litter.thatch + (map.a - 0.5) * 0.6 * spread),
        cover.soil.colour);
}
