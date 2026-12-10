#include "layer.wgsl"
#include "paving.wgsl"
#include "worked.wgsl"
#include "plants.wgsl"
#include "wind.wgsl"

// Turns (instance, vertex) into one corner of one blade. Shared by the camera's vertex shader
// and the shadow map's, so both draw exactly the same lawn.

// How much each kind of plant resists the wind: 0 = moves freely, 1 = does not move.
const STIFFNESS_THATCH: f32 = 0.75;
const STIFFNESS_TUFT: f32 = 0.0;
const STIFFNESS_WEED: f32 = 0.6;
const STIFFNESS_LYING: f32 = 1.0;     // leaves and bark: they lie where they fell
const STIFFNESS_CREEPER: f32 = 0.85;

// How much of the dead grass lying on a lawn is still lying there once the lawn has been raked
// off: litter on the bare earth. Only where the ground is still the ground it grew on - not in a
// hole, under a heap or on earth that has been dug over.
const THATCH_LEFT: f32 = 0.26;
const STILL_LEVEL: f32 = 0.004;   // how far the surface may have moved (m)

// (Not in the original.) How much darker a wet plant is than a dry one.
const WET_PLANT: f32 = 0.8;

// The blade that grows in one slot, already bent by the wind.
fn growBlade(slot: BladeSlot) -> Blade
{
    let fullSlots = f32(layer.fullSlots);
    var blade: Blade;
    var stiffness: f32;
    if (layer.kind == KIND_TUFT)
    {
        blade = tuftBlade(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_TUFT;
    }
    else if (layer.kind == KIND_THATCH)
    {
        blade = thatchStrand(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_THATCH;
    }
    else if (layer.kind == KIND_WEED)
    {
        blade = weedLeaf(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_WEED;
    }
    else if (layer.kind == KIND_LEAF)
    {
        blade = fallenLeaf(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_LYING;
    }
    else if (layer.kind == KIND_MULCH)
    {
        blade = barkChip(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_LYING;
    }
    else if (layer.kind == KIND_CREEPER)
    {
        blade = creeperLeaf(slot.cell, slot.index, slot.share, slot.widened, fullSlots, layer.cellSize, slot.cover, slot.ground);
        stiffness = STIFFNESS_CREEPER;
    }
    else
    {
        blade = stoneLump(slot.cell, slot.index, slot.share, fullSlots, layer.cellSize, slot.cover, slot.ground, layer.kind == KIND_GRAVEL);
        stiffness = STIFFNESS_LYING;
    }

    // Nothing grows out of paving.
    if (blade.present > 0.0 && beyondPaving(blade.root.xz) < 0.0)
    {
        blade.present = 0.0;
    }

    // (Not in the original.) Nor is anything drawn where water stands on the ground: the water's surface
    // is drawn with the ground, behind everything, and what lay on its bed near the camera - stones, dead
    // grass - showed on top of it, dry, as far as blades are drawn and no further: a ring in the water.
    // (But not from the very edge: plants stand in the shallows, this one a little further out than that
    // one - a ragged edge, as a bank has, and not a line.)
    if (blade.present > 0.0 && landShaped())
    {
        let wading = fract(sin(dot(blade.root.xz, vec2f(12.9898, 78.233))) * 43758.5453);
        let beside = landWithBank(blade.root.xz).y;
        if (beside > 0.015 + 0.09 * wading * wading)
        {
            blade.present = 0.0;
        }

        // What stands at the water's edge is wet, and a little darker for it.
        let wet = mix(1.0, WET_PLANT, wetBeside(beside));
        blade.baseColour *= wet;
        blade.tipColour *= wet;
    }

    // Nor where the ground has been worked and the lawn is gone: as the lawn goes, blade after blade.
    if (blade.present > 0.0 && frame.patching.y > 0.0)
    {
        let worked = workedAt(blade.root.xz);
        if (worked.g < 1.0)
        {
            var left = worked.g;
            if (layer.kind == KIND_THATCH)
            {
                left = max(left, THATCH_LEFT * (1.0 - sstep(0.5 * STILL_LEVEL, STILL_LEVEL, abs(worked.r))) * (1.0 - worked.b));
            }

            var going = cellSeed(slot.cell, slot.index + 977u);
            if (nextRandom(&going) >= left)
            {
                blade.present = 0.0;
            }
        }
    }

    if (blade.present > 0.0 && !isStone(layer.kind))
    {
        var state = cellSeed(slot.cell, slot.index + 101u);
        applyWind(&blade, nextRandom(&state), stiffness);
    }

    return blade;
}

// One corner of a blade's ribbon.
struct BladeVertex
{
    position: vec3f,
    normal: vec3f,
    side: vec3f,
    across: f32,    // -1 on one edge of the ribbon, +1 on the other, 0 at the tip
    along: f32,     // 0 at the root, 1 at the tip
    coverage: f32,  // 1, or less where the ribbon had to be drawn wider than it is
};

// The ribbon is a triangle strip: two vertices at every cut along the blade and one at the tip.
// 'minWidth' (m) is the narrowest it may be drawn; anything narrower is widened to that, and
// 'coverage' says by how much, so that it can be faded instead of flickering between pixels.
fn bladeVertex(blade: Blade, vertex: i32, minWidth: f32) -> BladeVertex
{
    let cut = min(u32(vertex) / 2u, layer.segments);
    let isTip = cut == layer.segments;
    let along = f32(cut) / f32(layer.segments);
    let across = select(f32(vertex & 1) * 2.0 - 1.0, 0.0, isTip);

    let point = bladePoint(blade, along);
    let drawn = max(point.halfWidth, 0.5 * minWidth);
    let coverage = point.halfWidth / drawn;

    return BladeVertex(point.position + point.side * across * drawn, point.normal, point.side, across, along, coverage);
}

// One corner of a stone (litter.wgsl, stoneLump): a low dome over an uneven outline of six
// corners, with a shoulder ring between its top and its foot, drawn as one triangle strip - a fan
// round the top (13 vertices, every other triangle empty), then the band between shoulder and foot
// (14). Its foot is a little below the ground, so that it sits in it rather than on it.
const STONE_CORNERS: i32 = 6;
const STONE_VERTICES: u32 = 27u;

fn stoneVertex(stone: Blade, vertex: i32) -> BladeVertex
{
    var corner: i32;
    var ring: i32;   // 0 its foot, 1 its shoulder, 2 its top
    if (vertex < 2 * STONE_CORNERS)
    {
        corner = vertex / 2;
        ring = select(1, 2, (vertex & 1) == 1);
    }
    else if (vertex == 2 * STONE_CORNERS)
    {
        corner = 0;
        ring = 1;
    }
    else
    {
        let k = min(vertex - 2 * STONE_CORNERS - 1, 2 * STONE_CORNERS + 1);
        corner = (k / 2) % STONE_CORNERS;
        ring = select(0, 1, (k & 1) == 0);
    }

    let radius = stone.width;
    let height = stone.tip.y - stone.root.y;
    let along = stone.facing;
    let across = perpendicular(along);

    // The outline: six corners, each its own distance out, the whole drawn out along its length.
    var state = pcgHash(u32(stone.twist * 65536.0) * 2654435761u + u32(corner));
    let angle = (f32(corner) + 0.35 * (nextRandom(&state) - 0.5)) * TAU / f32(STONE_CORNERS);
    let out_ = radius * mix(0.78, 1.18, nextRandom(&state));
    let flat_ = (cos(angle) * (1.0 + stone.roll) * along + sin(angle) * across) * out_;

    // Its top is off its middle, and its shoulder at its own height: no two alike, none a neat dome.
    var own = pcgHash(u32(stone.twist * 65536.0) * 2654435761u + 977u);
    let offTop = (vec2f(nextRandom(&own), nextRandom(&own)) - 0.5) * radius * 0.5;
    let shoulderAt = mix(0.5, 0.8, nextRandom(&own));

    var position: vec3f;
    if (ring == 2)
    {
        position = stone.root + vec3f(offTop.x, height, offTop.y);
    }
    else
    {
        var shoulder = 1.0;
        if (ring == 1)
        {
            shoulder = mix(0.55, 0.8, nextRandom(&state));
        }
        let rise = select(-0.25 * height, shoulderAt * height, ring == 1);
        position = stone.root + vec3f(flat_.x, 0.0, flat_.y) * shoulder + UP * rise;
    }

    // Lit as the smooth lump it stands for: the normal of the squashed ball through its corners.
    let fromMiddle = position - (stone.root + UP * (0.2 * height));
    let normal = normalize(vec3f(fromMiddle.x / max(radius * radius, 1e-8), fromMiddle.y / max(height * height, 1e-8), fromMiddle.z / max(radius * radius, 1e-8)));

    return BladeVertex(position, normal, vec3f(across.x, 0.0, across.y), 0.0, select(select(0.0, 0.6, ring == 1), 1.0, ring == 2), 1.0);
}

// A position that produces no pixels: every vertex of a missing blade goes here.
const NOWHERE: vec4f = vec4f(0.0, 0.0, 2.0, 1.0);
