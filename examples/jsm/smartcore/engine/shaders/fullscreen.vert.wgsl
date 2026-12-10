// One triangle that covers the whole screen, generated from gl_VertexIndex (no vertex buffer).
// outUv is (0,0) at the top-left and (1,1) at the bottom-right of the screen.

struct VertexOutput
{
    @builtin(position) position: vec4f,
    @location(0) outUv: vec2f,
};

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput
{
    var out: VertexOutput;
    let index = i32(vertexIndex);
    out.outUv = vec2f(f32((index << 1u) & 2), f32(index & 2));
    out.position = vec4f(out.outUv * 2.0 - 1.0, 0.0, 1.0);

    // (WebGPU's clip space has y up; Vulkan's, which the rest is written for, down)
    out.position.y = -out.position.y;
    return out;
}
