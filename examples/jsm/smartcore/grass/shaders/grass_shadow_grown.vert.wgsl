// grass_shadow.vert, drawing only the blades that are there: compute passes (grass_grow.comp, grass_list.comp)
// have gone through the draw's slots once and listed those that hold a blade, in the order of the
// slots, and the instances of this draw are the entries of that list - so nothing is spent on a slot
// that holds nothing, where the original draws every vertex of it to nowhere. (Not in the original.
// The blades drawn, and their order, are the same.)

#include "include/grass_shadow_vertex.wgsl"
#include "include/grown.wgsl"

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instanceIndex: u32) -> VertexOutput
{
    return grassShadowVertex(vertexIndex, grownBlades.slots[layer.listFirst + instanceIndex]);
}
