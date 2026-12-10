#include "frame.wgsl"
#include "common.wgsl"
#include "../../../engine/shaders/shared/solid_shade.wgsl"

// The sun's shadow map (set 2, fragment shaders only): the lawn's depth as seen from the sun,
// drawn by the shadow pass. Sampling it with a depth returns how much of the sun gets there.
@group(2) @binding(0) var shadowMap: texture_depth_2d;
@group(2) @binding(32) var shadowMapSampler: sampler_comparison;

// And the shade of whatever solid stands on or by the lawn - walls, houses - as the sun sees it:
// not the lawn's to draw, but handed to it.
@group(2) @binding(1) var solidShadeMap: texture_depth_2d;
@group(2) @binding(33) var solidShadeMapSampler: sampler_comparison;

// Share of the sunlight that reaches the ground far from the camera, where there is no shadow
// map, under a high sun. What is high in the canopy is lit; what is near the ground mostly is
// not, and less so the lower the sun, as shadows grow long.
const FAR_SUN_LOW: f32 = 0.45;

// One lookup of the shadow map: GLSL's texture(shadowMap, coordinate).
// (Vulkan's sampler has a white border - everything outside the map is lit; WebGPU has no border.)
fn shadowMapAt(coordinate: vec3f) -> f32
{
    return select(1.0, textureSampleCompareLevel(shadowMap, shadowMapSampler, coordinate.xy, coordinate.z), all(coordinate.xy >= vec2f(0.0)) && all(coordinate.xy <= vec2f(1.0)));
}

// Fraction of the sun's light that reaches 'position', 0 to 1.
// 'heightInCanopy': 0 on the ground, 1 at the top of the plants around the point.
fn sunVisibility(position: vec3f, heightInCanopy: f32) -> f32
{
    let clip = frame.sunViewProjection * vec4f(position, 1.0);
    let coordinate = vec3f(clip.xy * 0.5 + 0.5, min(clip.z, 1.0));

    // The sun is half a degree wide, so the shadow of a blade a few centimetres up is sharp to
    // well under a millimetre. Four filtered lookups half a texel apart soften the edge by about
    // one texel, which hides the map's grid and no more.
    let texel = frame.shadow.x;
    var lit = shadowMapAt(coordinate + vec3f(-0.5, -0.5, 0.0) * texel)
            + shadowMapAt(coordinate + vec3f(0.5, -0.5, 0.0) * texel)
            + shadowMapAt(coordinate + vec3f(-0.5, 0.5, 0.0) * texel)
            + shadowMapAt(coordinate + vec3f(0.5, 0.5, 0.0) * texel);
    lit *= 0.25;

    // The map only reaches so far; beyond it, fade to what a point at this height gets on average.
    let fade = sstep(frame.shadow.y, frame.shadow.z, distanceForDetail(distance(position, frame.cameraPosition.xyz)));
    let low = FAR_SUN_LOW * sstep(0.0, 0.7, frame.sunDirection.y);
    let pastPlants = mix(lit, mix(low, 1.0, saturate(heightInCanopy)), fade);

    // ... and past whatever solid stands in the sun's way.
    return pastPlants * sunPastSolids(solidShadeMap, solidShadeMapSampler, frame.shadeToMap, frame.shade, frame.shadeMiddle.xy, position, vec3f(0.0, 1.0, 0.0), frame.sunDirection.y);
}
