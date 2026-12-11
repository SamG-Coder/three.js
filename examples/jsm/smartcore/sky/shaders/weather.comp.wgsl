// Draws the weather map: a top-down, tiling texture that says where the main cloud layer has
// clouds and what kind. Redrawn every frame, which is what lets the sky evolve.
//   R  = coverage: 0 = clear, 1 = solid cloud
//   G  = cloud type: 0 = thin flat sheet, 1 = tall cumulus
//   BA = a smooth 2D offset in [0, 1] (0.5 = none) that the cloud shader uses to bend its shape
//        noise, which hides the fact that the noise repeats every few kilometres
// One repeat of the map covers frame.weather.z metres of world.

#include "include/frame.wgsl"
#include "include/common.wgsl"

@group(1) @binding(0) var planarNoise: texture_2d<f32>;
@group(1) @binding(32) var planarNoiseSampler: sampler;
@group(1) @binding(1) var weatherMap: texture_storage_2d<rgba16float, write>;

// Width of the soft edge of a cloud field, as a fraction of the coverage field's range.
// Across the edge the sky goes from isolated puffs to a continuous deck, so a wide edge means
// broad areas of separate cloudlets.
const FIELD_EDGE: f32 = 0.45;

// How full the centre of a cloud field gets when the sky is almost clear.
const FIELD_MIN_FILL: f32 = 0.35;

// Coverage of the scattered cloudlets between fields, as a fraction of the requested cover, and
// the range of the small-scale noise over which a group of them fades in.
const SCATTER_FILL: f32 = 0.95;
const SCATTER_PATCH_LOW: f32 = 0.40;
const SCATTER_PATCH_HIGH: f32 = 0.58;

// How much of that cover the cloudlets have where they are thinnest, and where fullest.
const SCATTER_THIN: f32 = 0.5;
const SCATTER_FULL: f32 = 1.2;

const FIELD_CONTRAST: f32 = 6.0;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gl_GlobalInvocationID: vec3u)
{
    let texel = vec2i(gl_GlobalInvocationID.xy);
    let uv = (vec2f(texel) + 0.5) / vec2f(textureDimensions(weatherMap));

    // Two noise fields moving at different velocities (see WeatherSystem). Where they reinforce
    // each other clouds build; as they slide apart the clouds dissolve. Frequencies must be whole
    // numbers so the map still tiles. (textureLod: compute shaders have no implicit derivatives.)
    let systems = textureSampleLevel(planarNoise, planarNoiseSampler, uv + frame.coverageDrift.xy, 0.0).r;                          // ~15 km
    let clumps = textureSampleLevel(planarNoise, planarNoiseSampler, uv * 3.0 + frame.coverageDrift.zw + vec2f(0.37, 0.11), 0.0).r;  // ~5 km
    let patches = textureSampleLevel(planarNoise, planarNoiseSampler, (uv + frame.coverageDrift.xy) * 8.0 + vec2f(0.83, 0.47), 0.0).r; // ~2 km

    // The noise hugs 0.5; stretch it so that it fills [0, 1] roughly evenly. A threshold of
    // (1 - amount) then puts cloud over about 'amount' of the map.
    let blended = systems * 0.45 + clumps * 0.33 + patches * 0.22;
    let field = saturate((blended - 0.5) * FIELD_CONTRAST + 0.5);

    // Clouds appear where the field exceeds a threshold set by the requested amount of cover.
    // The centre of a field only closes up completely when the sky is close to overcast;
    // otherwise blue gaps remain between the lumps.
    let amount = frame.weather.x;
    var coverage = sstep(0.0, FIELD_EDGE, field - (1.0 - amount)) * mix(FIELD_MIN_FILL, 1.0, amount);

    // Between the fields the sky is not empty: loose groups of small separate cloudlets fill it,
    // more of them the cloudier the day.
    // (Not as the original has it, where they are all of a size: the cloudlets are the lumps of a noise
    // that repeats every few kilometres, and under an even cover the same ones stood in rows across the
    // sky. Their cover now swells and thins from one kilometre or two to the next - here small and far
    // apart, there larger and running together - which the repeats do not share.)
    let swell = textureSampleLevel(planarNoise, planarNoiseSampler, uv * 6.0 + frame.coverageDrift.zw * 2.0 + vec2f(0.57, 0.23), 0.0).r;   // ~2.5 km
    let scattered = amount * SCATTER_FILL * sstep(SCATTER_PATCH_LOW, SCATTER_PATCH_HIGH, patches)
                  * mix(SCATTER_THIN, SCATTER_FULL, sstep(0.4, 0.6, swell));
    coverage = max(coverage, scattered);

    // (Not in the original.) A sky closed over: no gap is left clear. Where the fields leave one the layer
    // is thin - thinner here, a little thicker there, by the kilometre - and it is those thin places that
    // are bright from below; the heaps stay as thick as they were, and dark.
    let thin = mix(0.76, 0.86, sstep(0.3, 0.7, swell)) + 0.05 * (clumps - 0.5);
    coverage = mix(coverage, max(coverage, thin), frame.weather.w);

    // Cloud type varies over very large regions and, more strongly, from one kilometre-sized
    // heap to the next: those heaps are the thick lumps that look grey from below. Within a
    // field the centre is also taller than the edges, which stay a thin, finely textured sheet.
    let regions = textureSampleLevel(planarNoise, planarNoiseSampler, uv * 2.0 + frame.coverageDrift.xy + vec2f(0.71, 0.29), 0.0).a;
    let heaps = textureSampleLevel(planarNoise, planarNoiseSampler, (uv + frame.coverageDrift.xy) * 9.0 + vec2f(0.19, 0.91), 0.0).r;
    let type_ = saturate(frame.weather.y + (regions - 0.5) * 2.0 + (heaps - 0.5) * 2.5 + (coverage - 0.55) * 1.2);

    // Travels with the wind (drift A), so the bend stays attached to the clouds it shapes.
    let bend = textureSampleLevel(planarNoise, planarNoiseSampler, uv * 2.0 + frame.coverageDrift.xy + vec2f(0.13, 0.57), 0.0).rb;

    textureStore(weatherMap, texel, vec4f(coverage, type_, bend));
}
