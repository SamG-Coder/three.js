#include "blade_vertex.wgsl"

// What grass_shadow.vert and grass_shadow_grown.vert share.

// Close to, every blade casts a shadow at least as wide as a texel of the lawn's shadow map - about
// this wide (m) - and the many thin blades of a lawn shade one another and the ground under them
// through and through. Thinned out, the blades left stand for many, and each casts as much more
// shadow as makes the lawn as dark and as dappled as when it is drawn blade for blade: wider by the
// share of the blades it stands for, to this power (measured against far tiles drawn in full,
// SMARTCORE_FAR_REFERENCE; shadows overlap, so less than in proportion). Only thinning counts: a
// kind of plant fading out at the end of its range stands for nothing more.
const NEAR_SHADOW_WIDTH: f32 = 0.006;
const SHADOW_SPREAD_POWER: f32 = 0.7;

// That holds down to about this share of a cell's slots drawn (FAR_SHADOW_MEASURED / full slots: the
// thinning about 160 m off, as the far tiles count it; the lawn near never thins so far). Thinned
// further, far out, the blades widen their shadows by much less again: widened as much, the ground far
// off came out darker than far tiles drawn in full, and in a ring - from 300 m up, 24 in 255 darker
// from 320 m out. Measured against tiles drawn in full (SMARTCORE_FAR_DETAIL=0.1), standing and from
// 100 and 300 m up: now within 9 in 255 of them, with no step.
const FAR_SHADOW_MEASURED: f32 = 0.3;
const FAR_SHADOW_SPREAD_POWER: f32 = 0.2;

struct VertexOutput
{
    @builtin(position) position: vec4f,
};

// One corner of one blade as the sun sees it.
fn grassShadowVertex(vertexIndex: u32, instance: u32) -> VertexOutput
{
    var out: VertexOutput;
    let slot = bladeSlot(i32(instance));
    let blade = growBlade(slot);
    if (blade.present <= 0.0)
    {
        out.position = NOWHERE;
        // (WebGPU's clip space has y up; Vulkan's, which the rest is written for, down)
        out.position.y = -out.position.y;
        return out;
    }

    // Widened to a texel of the map, so that thin blades do not slip between its samples.
    // (How thinned out it is: layer.wgsl.)
    let thinned = slot.thinned;
    let measured = FAR_SHADOW_MEASURED / f32(layer.fullSlots);
    let spread = pow(max(thinned, measured), -SHADOW_SPREAD_POWER) * pow(min(thinned / measured, 1.0), -FAR_SHADOW_SPREAD_POWER);
    let minWidth = max(layer.minWidth, NEAR_SHADOW_WIDTH * spread);

    var vertex: BladeVertex;
    if (isStone(layer.kind))
    {
        vertex = stoneVertex(blade, i32(vertexIndex));
    }
    else
    {
        vertex = bladeVertex(blade, i32(vertexIndex), minWidth);
    }
    out.position = frame.sunViewProjection * vec4f(vertex.position, 1.0);

    // (WebGPU's clip space has y up; Vulkan's, which the rest is written for, down)
    out.position.y = -out.position.y;
    return out;
}
