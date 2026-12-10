// The slots of the frame's draws that hold a blade, listed by grass_grow.comp and grass_list.comp:
// each draw's from layer.listFirst on, in the order of the slots. (Mirrors Rendering/BladeLists.js.)
struct GrownBlades
{
    slots: array<u32>,
};

@group(0) @binding(1) var<storage, read> grownBlades: GrownBlades;
