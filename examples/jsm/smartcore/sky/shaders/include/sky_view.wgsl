#include "common.wgsl"

// Mapping between a world-space direction and a texel of the sky-view lookup table.
//   u = compass heading, all the way round
//   v = elevation, squared so that most texels sit near the horizon, where the sky changes fastest
// skyview.frag writes the table with skyViewDirection(); clouds.frag reads it with skyViewUv().

fn skyViewDirection(uv: vec2f) -> vec3f
{
    let azimuth = uv.x * 2.0 * PI;
    let v = uv.y * 2.0 - 1.0;
    let elevation = sign(v) * v * v * (0.5 * PI);

    let horizontal = cos(elevation);
    return vec3f(sin(azimuth) * horizontal, sin(elevation), -cos(azimuth) * horizontal);
}

fn skyViewUv(direction: vec3f) -> vec2f
{
    let elevation = asin(clamp(direction.y, -1.0, 1.0));
    let v = sign(elevation) * sqrt(abs(elevation) / (0.5 * PI));
    let azimuth = atan2(direction.x, -direction.z);

    return vec2f(fract(azimuth / (2.0 * PI)), v * 0.5 + 0.5);
}
