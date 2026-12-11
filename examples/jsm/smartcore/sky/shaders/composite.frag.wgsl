// The picture of the sky. For each pixel, back to front:
//   1. clear sky (from the sky-view lookup table) and the sun's disc
//   2. the high cloud sheet                         include/high_clouds.glsl
//   3. the main cloud layer, already rendered by cloud_march.frag or cloud_pathtrace.frag
//   4. camera glare around the sun
// The result is radiance, not yet a colour for the screen: whoever shows the picture puts the
// rest of the scene in front of it and applies exposure and tone mapping to both.

#include "include/cloud_resources.wgsl"

// Set 2: the main cloud layer (format described in include/cloud_output.glsl).
@group(2) @binding(0) var cloudLayer: texture_2d<f32>;
@group(2) @binding(32) var cloudLayerSampler: sampler;

#include "include/cloud_frame_inputs.wgsl"
#include "include/sky_view.wgsl"
#include "include/high_clouds.wgsl"
#include "include/cloud_output.wgsl"

const SUN_COS_RADIUS: f32 = 0.99998918;  // the sun's disc is 0.53 degrees across
const SUN_EDGE_SOFTNESS: f32 = 4.0e-6;

// Disc radiance relative to the sun's illuminance. The physical value is about ten times higher;
// this is already far beyond white and keeps the disc stable when it shines through thin cloud.
const SUN_DISC_BRIGHTNESS: f32 = 1500.0;

// Glare: light from the sun that the camera's lens spreads over the picture around it.
// Radiance relative to the visible sunlight = STRENGTH / (angle^2 + CORE^2), angles in degrees.
const GLARE_STRENGTH: f32 = 0.5;
const GLARE_CORE: f32 = 0.5;
const GLARE_REACH: f32 = 10.0;  // degrees over which the glare dies away

fn sunDisc(origin: vec3f, direction: vec3f) -> vec3f
{
    let mu = dot(direction, frame.sunDirection.xyz);
    if (mu < SUN_COS_RADIUS - SUN_EDGE_SOFTNESS)
    {
        return vec3f(0.0);
    }

    let disc = sstep(SUN_COS_RADIUS - SUN_EDGE_SOFTNESS, SUN_COS_RADIUS + SUN_EDGE_SOFTNESS, mu);
    return disc * SUN_DISC_BRIGHTNESS * frame.sunIlluminance.rgb * atmosphereTransmittance(origin, direction);
}

fn sunGlare(direction: vec3f) -> vec3f
{
    let angle = degrees(acos(clamp(dot(direction, frame.sunDirection.xyz), -1.0, 1.0)));
    let falloff = GLARE_STRENGTH / (angle * angle + GLARE_CORE * GLARE_CORE) * exp(-angle / GLARE_REACH);
    return inVisibleSun * falloff;
}

// How far to every side a cloud's edge is blurred, in the pixels the clouds are marched at.
const EDGE_BLUR: f32 = 3.5;

@fragment
fn main(inputs: CloudFrameInputs) -> @location(0) vec4f
{
    readCloudFrameInputs(inputs);

    let direction = viewDirection(inUv);
    let origin = cameraPlanetPosition();

    let clearSky = textureSampleLevel(skyView, skyViewSampler, skyViewUv(direction), 0.0).rgb;
    var color = clearSky + sunDisc(origin, direction);

    let high = shadeHighClouds(origin, direction, frameCloudLight());
    let highLayer = packCloudLayer(high.scattered, high.transmittance, high.distance, clearSky, origin, direction, vec4f(0.0));
    color = color * highLayer.a + highLayer.rgb;

    var mainLayer = textureSampleLevel(cloudLayer, cloudLayerSampler, inUv, 0.0);

    // (Not in the original, where the clouds are put on as they were marched: their edges as hard as
    // the pixels.) Round its edge a cloud is blurred a little: taken with what lies a few pixels to
    // every side. Where the sky is clear, or the cloud solid, nothing is changed - it is its edge, where
    // about half the sky shows through, that goes soft.
    let reach = EDGE_BLUR / vec2f(textureDimensions(cloudLayer));
    var soft = mainLayer * 0.2;
    for (var n = 0; n < 4; n++)
    {
        let turn = vec2f(select(-1.0, 1.0, (n & 1) == 0), select(-1.0, 1.0, n < 2));
        soft += 0.12 * textureSampleLevel(cloudLayer, cloudLayerSampler, inUv + turn * reach * 0.6, 0.0);
        soft += 0.08 * textureSampleLevel(cloudLayer, cloudLayerSampler, inUv + vec2f(turn.x * f32(n < 2), turn.y * f32(n >= 2)) * reach, 0.0);
    }

    mainLayer = mix(mainLayer, soft, saturate(6.0 * soft.a * (1.0 - soft.a)));
    color = color * mainLayer.a + mainLayer.rgb;

    color += sunGlare(direction);

    let outColor = vec4f(color, 1.0);
    return outColor;
}
