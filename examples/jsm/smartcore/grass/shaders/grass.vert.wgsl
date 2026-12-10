// Draws the blades of one kind of plant for the camera. There is no vertex buffer: every blade
// is worked out here from gl_InstanceIndex (which slot of which cell) and gl_VertexIndex (which
// corner of its ribbon). See include/layer.wgsl and include/plants.wgsl.

#include "include/grass_vertex.wgsl"

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instanceIndex: u32) -> VertexOutput
{
    return grassVertex(vertexIndex, instanceIndex);
}
