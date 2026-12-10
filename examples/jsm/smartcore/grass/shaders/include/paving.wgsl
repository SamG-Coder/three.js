#include "frame.wgsl"

// The ground that is not lawn, because something else lies there: straight strips (a road, a
// footpath) and rectangular patches (a slab, a floor). Nothing grows on them, and whatever lies
// there is drawn over the lawn's ground by whoever put it there. Mirrors Lawn/PavedStrip.cs and
// Lawn/PavedPatch.cs.

const PAVED_MOST: i32 = 6;     // PavedStrip.Most; the size of frame.paved
const PATCHES_MOST: i32 = 32;  // PavedPatch.Most; half the size of frame.patches

// How far a spot on the ground (x, z) is from the nearest paving, in metres: negative on it,
// positive on the lawn (and zero or more where there is none at all).
fn beyondPaving(ground: vec2f) -> f32
{
    var beyond = 1e9;
    for (var i = 0; i < PAVED_MOST; i++)
    {
        let strip = frame.paved[i];
        beyond = min(beyond, abs(dot(ground, strip.xy) - strip.z) - strip.w);
    }

    let patches = min(i32(frame.patching.x), PATCHES_MOST);
    for (var i = 0; i < patches; i++)
    {
        let place = frame.patches[2 * i];
        let halfSize = frame.patches[2 * i + 1].xy;
        let from_ = ground - place.xy;
        let outside = abs(vec2f(dot(from_, place.zw), from_.x * place.w - from_.y * place.z)) - halfSize;
        beyond = min(beyond, max(outside.x, outside.y));
    }

    return beyond;
}
