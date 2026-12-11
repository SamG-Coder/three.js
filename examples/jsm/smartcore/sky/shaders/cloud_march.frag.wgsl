// FAST cloud integrator: one ray-march per pixel, with multiple scattering approximated by a
// formula (include/cloud_lighting.glsl). Writes the main cloud layer; composite.frag adds the sky.
// The slower, more faithful alternative is cloud_pathtrace.frag.

#include "include/cloud_resources.wgsl"
#include "include/cloud_frame_inputs.wgsl"
#include "include/sky_view.wgsl"
#include "include/cloud_march.wgsl"
#include "include/cloud_output.wgsl"

@fragment
fn main(inputs: CloudFrameInputs) -> @location(0) vec4f
{
    readCloudFrameInputs(inputs);

    let origin = cameraPlanetPosition();
    let direction = viewDirection(inUv);
    let jitter = pixelNoise(gl_FragCoord.xy);

    let clouds = marchClouds(origin, direction, frameCloudLight(), jitter);

    let clearSky = textureSampleLevel(skyView, skyViewSampler, skyViewUv(direction), 0.0).rgb;
    let outCloudLayer = packCloudLayer(clouds.scattered, clouds.transmittance, clouds.distance, clearSky, origin, direction, vec4f(lightUnderCloud(frameCloudLight()), frame.weather.w));
    return outCloudLayer;
}
