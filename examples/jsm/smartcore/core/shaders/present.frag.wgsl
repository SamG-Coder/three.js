// The last pass: turns the multisampled scene (sky, ground and blades, as radiance) into the
// picture on screen. Each sample is tone mapped on its own and the results are averaged.
// Averaging first would let one very bright sample (a glint on a blade, the edge of the sun)
// outweigh the others and leave a jagged edge. Where the scene is drawn larger than the screen,
// each pixel on screen averages all the samples of the block of the scene's pixels it covers, as
// a camera's pixel takes in all the light falling on it.

#include "include/tonemap.wgsl"

@group(0) @binding(0) var scene: texture_multisampled_2d<f32>;

// The light arriving on the ground (the sky's maps): what the camera meters.
@group(0) @binding(1) var sunOnGround: texture_2d<f32>;
@group(0) @binding(33) var sunOnGroundSampler: sampler;
@group(0) @binding(2) var skyOnGround: texture_2d<f32>;
@group(0) @binding(34) var skyOnGroundSampler: sampler;

// Mirrors CameraConstants in Rendering/PresentPass.cs.
struct CameraConstants
{
    veil: vec4f,      // rgb = veiling glare in full sun (see tonemap.glsl), a = exposure in full sun
    metering: vec4f,  // xy = where the camera stands in the ground-light maps, z = sine of the sun's
                      // height, w = how far the exposure follows the light (0 = not at all)
    sampling: vec4f,  // x = how many times larger each way the scene is than the picture on screen
}

@group(0) @binding(15) var<uniform> camera: CameraConstants;

@fragment
fn main(@builtin(position) gl_FragCoord: vec4f) -> @location(0) vec4f
{
    // The light on a white card lying at the camera's feet.
    let light = textureSampleLevel(sunOnGround, sunOnGroundSampler, camera.metering.xy, 0.0).rgb * camera.metering.z
              + textureSampleLevel(skyOnGround, skyOnGroundSampler, camera.metering.xy, 0.0).rgb;
    let exposure = meteredExposure(camera.veil.a, light, camera.metering.w);

    let scale = max(i32(camera.sampling.x), 1);
    let first = vec2i(gl_FragCoord.xy) * scale;
    let samples = i32(textureNumSamples(scene));

    var sum = vec3f(0.0);
    for (var y = 0; y < scale; y++)
    {
        for (var x = 0; x < scale; x++)
        {
            for (var i = 0; i < samples; i++)
            {
                sum += tonemap(textureLoad(scene, first + vec2i(x, y), i).rgb, exposure);
            }
        }
    }

    let outColour = vec4f(addGlare(sum / f32(samples * scale * scale), camera.veil.rgb), 1.0);
    return outColour;
}
