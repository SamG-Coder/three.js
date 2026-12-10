#include "frame.wgsl"
#include "common.wgsl"

// The sky over the lawn (set 3, fragment shaders only). The lawn does not know how the sky is
// made; it is handed three pictures of it by whoever draws the sky:
//   skyImage     the sky as the camera sees it: radiance for every pixel of the screen
//   sunOnGround  top-down map of the sunlight arriving on the ground, cloud shadows included
//   skyOnGround  top-down map of the light arriving on the ground from the rest of the sky
// The two maps hold the radiance a white, matt card would have under that light - facing the sun
// for the first, lying level for the second - so a surface's radiance is its albedo times the
// map (times how squarely it faces the sun, for the first).
@group(3) @binding(0) var skyImage: texture_2d<f32>;
@group(3) @binding(32) var skyImageSampler: sampler;
@group(3) @binding(1) var sunOnGround: texture_2d<f32>;
@group(3) @binding(33) var sunOnGroundSampler: sampler;
@group(3) @binding(2) var skyOnGround: texture_2d<f32>;
@group(3) @binding(34) var skyOnGroundSampler: sampler;

// And the sky without its clouds, by direction: heading across, elevation down (squared, so that most
// of it is near the horizon) - as the sky's own table (SmartClouds, include/sky_view.glsl). What far
// land fades into through the air: its clouds are behind the land, not in front of it.
@group(3) @binding(3) var clearSky: texture_2d<f32>;
@group(3) @binding(35) var clearSkySampler: sampler;

fn clearSkyIn(direction: vec3f) -> vec3f
{
    let elevation = asin(clamp(direction.y, -1.0, 1.0));
    let v = sign(elevation) * sqrt(abs(elevation) / (0.5 * PI));
    let heading = atan2(direction.x, -direction.z);
    return textureSampleLevel(clearSky, clearSkySampler, vec2f(fract(heading / (2.0 * PI)), v * 0.5 + 0.5), 0.0).rgb;
}

// The light at one spot on the lawn.
struct Daylight
{
    sun: vec3f,  // on a surface facing the sun; black in a cloud's shadow
    sky: vec3f,  // on level ground, from the whole sky
};

// 'xz' in metres.
fn daylightAt(xz: vec2f) -> Daylight
{
    // (Not in the original.) A far tile's picture is kept for a long time, and the light changes under
    // it - clouds pass, the sun reddens: so it is drawn twice, under a white sun alone and under a white
    // sky alone, and the light there is at each spot is put on when it is shown (far_tiles.wgsl). What
    // the ground gives back is in proportion to the light on it, so the two together are the same picture.
    if (frame.capture.x > 0.5 && frame.bake.z > 0.5)
    {
        let sunAlone = frame.bake.z < 1.5;
        return Daylight(select(vec3f(0.0), vec3f(1.0), sunAlone), select(vec3f(1.0), vec3f(0.0), sunAlone));
    }

    let uv = (xz - frame.groundLight.xy) * frame.groundLight.z + 0.5;
    return Daylight(textureSampleLevel(sunOnGround, sunOnGroundSampler, uv, 0.0).rgb, textureSampleLevel(skyOnGround, skyOnGroundSampler, uv, 0.0).rgb);
}

// Everything that arrives on a level patch of the lawn.
fn lightOnLevelGround(light: Daylight) -> vec3f
{
    return light.sun * max(frame.sunDirection.y, 0.0) + light.sky;
}
