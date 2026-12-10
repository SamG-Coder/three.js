#include "frame.wgsl"

// The ground that has been worked: dug into, heaped up, raked bare. The lawn does not know how;
// it is handed a picture of the ground round the camera (Lawn/WorkedGround.cs) with a texel for
// every point of a grid: r = how far the surface is above the level lawn (m), g = how much lawn
// is left (1 = untouched, 0 = bare earth), b = how loose the earth lies. Where lawn is gone
// nothing grows, and the earth is drawn by whoever keeps it.
@group(1) @binding(3) var workedMap: texture_2d<f32>;
@group(1) @binding(35) var workedMapSampler: sampler;

// What the picture says of a spot on the ground (x, z); untouched lawn where it says nothing.
fn workedAt(ground: vec2f) -> vec4f
{
    let reach = frame.patching.y;
    let away = distance(ground, frame.cameraPosition.xz);
    if (away >= reach)
    {
        return vec4f(0.0, 1.0, 0.0, 0.0);
    }

    // (The same fading towards the edge of what the picture holds as whoever draws the earth uses.)
    let worked = textureSampleLevel(workedMap, workedMapSampler, ground * frame.patching.z + frame.patching.w, 0.0);
    let counts = 1.0 - sstep(0.86 * reach, reach, away);
    return vec4f(worked.r * counts, mix(1.0, worked.g, counts), worked.b, worked.a);
}

// True where the lawn's own ground is not drawn, because the lawn there is not whole.
fn groundIsWorked(ground: vec2f) -> bool
{
    return frame.patching.y > 0.0 && workedAt(ground).g < 1.0 - 1e-3;
}
