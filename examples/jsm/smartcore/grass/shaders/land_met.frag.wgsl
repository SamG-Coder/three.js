// How far off (m) the pixel's ray meets the land drawn as triangles (land_met.vert.wgsl).

#include "include/land.wgsl"

struct FragmentOutput
{
    @location(0) outMet: vec4f,
    @builtin(frag_depth) depth: f32,
};

@fragment
fn main(@builtin(position) fragCoord: vec4f, @location(0) inPosition: vec3f, @location(1) @interpolate(flat) inLevel: u32) -> FragmentOutput
{
    // Every square of the land is drawn whole, the coarser under the finer: a square's triangles are
    // kept where the land is told from that square, and nowhere a finer one holds the place - there a
    // coarse square's are only roughly the land's shape, and may stand well over it.
    if (findLand(inPosition.xz).level < i32(inLevel))
    {
        discard;
    }

    // (Its depth is written from here, though it is what it would be anyway: so that what is left out
    // above leaves no depth behind it either, in front of the finer square's triangles.)
    return FragmentOutput(vec4f(distance(inPosition, frame.cameraPosition.xyz), 0.0, 0.0, 1.0), fragCoord.z);
}
