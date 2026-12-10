// Goes through the slots of one draw of blades, once each, and marks those that hold a blade:
// grass_list.comp then lists the marked slots in order, and the draw has an instance for each of
// those and no other (grass_grown.vert, grass_shadow_grown.vert), where the original draws every
// vertex of an empty slot to nowhere. A slot's blade is grown here exactly as the vertex shaders
// grow it (include/blade_vertex.wgsl), so the same blades are drawn, in the same order. (Not in the original.)

#include "include/blade_vertex.wgsl"

// A bit to a slot, each draw's slots one after another from layer.markFirst on; all clear before
// the pass. Mirrors Rendering/BladeLists.js.
struct BladeMarks
{
    marks: array<atomic<u32>>,
};

@group(2) @binding(0) var<storage, read_write> bladeMarks: BladeMarks;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    // (The workgroups are laid out in rows: there may be more than one row can hold.)
    let instance = globalInvocationId.y * layer.markRow + globalInvocationId.x;
    if (instance >= layer.slotCount)
    {
        return;
    }

    let blade = growBlade(bladeSlot(i32(instance)));
    if (blade.present > 0.0)
    {
        let bit = layer.markFirst + instance;
        atomicOr(&bladeMarks.marks[bit >> 5u], 1u << (bit & 31u));
    }
}
