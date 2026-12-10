// Works out the light that reaches the ground through the sky, for whatever stands on it.
// Two top-down maps centred near the camera (frame.groundLight), one texel per patch of ground:
//   sunOnGround   rgb = sunlight arriving there, through the air and through the clouds above
//   skyOnGround   rgb = light arriving there from the rest of the sky, clouds included
// Both are stored as the radiance a white, matt card would have under that light - facing the
// sun for the first, lying level for the second - so a surface's own radiance is its albedo
// times the map (times how squarely it faces the sun, for the first).
// The shadows that clouds drag across the ground are the dark patches of the first map.

#include "include/cloud_resources.wgsl"

@group(2) @binding(0) var sunOnGround: texture_storage_2d<rgba16float, write>;
@group(2) @binding(1) var skyOnGround: texture_storage_2d<rgba16float, write>;

#include "include/frame.wgsl"
#include "include/atmosphere.wgsl"
#include "include/cloud_lighting.wgsl"
#include "include/cloud_march.wgsl"

// Share of the blue sky's light that still reaches the ground under a cloud, from the open sky
// to the sides of it.
const SKY_UNDER_CLOUD: f32 = 0.45;

// Share of the sunlight falling on a cloud that comes out of its base as soft white light.
const CLOUD_GLOW: f32 = 0.25;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gl_GlobalInvocationID: vec3u)
{
    let texel = vec2i(gl_GlobalInvocationID.xy);
    let uv = (vec2f(texel) + 0.5) / vec2f(textureDimensions(sunOnGround));
    let xz = frame.groundLight.xy + (uv - 0.5) * frame.groundLight.z;

    let light = computeCloudLight();
    let toSun = light.sunDirection;

    // The spot on the ground, relative to the planet centre, which is straight below the camera.
    let spot = vec3f(xz.x - frame.cameraPosition.x, PLANET_RADIUS + 1.0, xz.y - frame.cameraPosition.z);

    // How much of the sun the clouds above the spot let through, and the sunlight the air lets
    // through on a clear day. The last degrees of a setting sun fade out instead of switching off.
    let risen = sstep(0.0, 0.03, toSun.y);
    var clear = 1.0;
    if (risen > 0.0)
    {
        clear = cloudTransmittance(spot, toSun);
    }
    let sun = frame.sunIlluminance.rgb * atmosphereTransmittance(spot, toSun) * risen;

    // Under a cloud the ground loses the sun and part of the blue sky, and gains the cloud's glow.
    let glow = light.sun * max(toSun.y, 0.0) * CLOUD_GLOW * (1.0 - clear) / PI;
    let sky = light.skyAmbient * mix(SKY_UNDER_CLOUD, 1.0, clear) + glow;

    textureStore(sunOnGround, texel, vec4f(sun * clear / PI, 1.0));
    textureStore(skyOnGround, texel, vec4f(sky, 1.0));
}
