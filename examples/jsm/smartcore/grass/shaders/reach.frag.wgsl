// How far the rays of each block of pixels are clear of the land (include/follow_ray.wgsl): one
// pixel here for a block of the screen's, drawn before the backdrop, which starts each of its rays
// from what this found. (Not in the original.)

#include "include/land.wgsl"
#include "include/follow_ray.wgsl"

@fragment
fn main(@builtin(position) fragCoord: vec4f) -> @location(0) vec4f
{
    // The ray through the middle of the block, as the backdrop makes its pixels' rays.
    let uv = (floor(fragCoord.xy) + 0.5) * f32(REACH_BLOCK) * frame.resolution.zw;
    let ndc = uv * 2.0 - 1.0;
    let direction = normalize(
        frame.cameraForward.xyz
        + frame.cameraRight.xyz * (ndc.x * frame.cameraRight.w + frame.capture.y)
        - frame.cameraUp.xyz * (ndc.y * frame.cameraUp.w - frame.capture.z));

    // From the middle of a block to its corner, in the size of a pixel a metre off (frame.timing.z).
    let spread = 0.7072 * f32(REACH_BLOCK) * frame.timing.z;
    if (!landShaped() || frame.groundLight.w < 0.5)
    {
        return vec4f(0.0);
    }

    return vec4f(safeReach(frame.cameraPosition.xyz, direction, spread), 0.0, 0.0, 1.0);
}
