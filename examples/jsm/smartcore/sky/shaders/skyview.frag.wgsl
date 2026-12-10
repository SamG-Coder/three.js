// Fills the sky-view lookup table: the clear-sky radiance for every direction, as seen from the
// camera's altitude. See include/sky_view.glsl for how texels map to directions.

#include "include/frame.wgsl"
#include "include/atmosphere.wgsl"
#include "include/sky_view.wgsl"

@fragment
fn main(@location(0) inUv: vec2f) -> @location(0) vec4f
{
    let origin = vec3f(0.0, PLANET_RADIUS + max(frame.cameraPosition.y, 1.0), 0.0);
    let direction = skyViewDirection(inUv);

    let outRadiance = vec4f(skyRadiance(origin, direction, frame.sunDirection.xyz, frame.sunIlluminance.rgb), 1.0);
    return outRadiance;
}
