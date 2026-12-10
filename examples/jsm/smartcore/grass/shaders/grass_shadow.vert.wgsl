// Draws the same blades as grass.vert, as seen from the sun, into the shadow map (depth only).

#include "include/grass_shadow_vertex.wgsl"

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instanceIndex: u32) -> VertexOutput
{
    return grassShadowVertex(vertexIndex, instanceIndex);
}
