// The land as a surface of triangles, drawn to find how far off each pixel's ray meets it
// (land_met.frag.wgsl): one square of the land's samples at a time (include/land.wgsl), a corner of a
// triangle at every sample. (Not in the original, where every pixel follows its ray to the land
// step by step: the backdrop still does, but from where this says the land is.)

#include "include/land.wgsl"

struct VertexOutput
{
    @builtin(position) position: vec4f,
    @location(0) outPosition: vec3f,
    @location(1) @interpolate(flat) outLevel: u32,
};

// How far off the farthest land is drawn (m): the backdrop's FARTHEST.
const MET_FARTHEST: f32 = 40000.0;

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) level: u32) -> VertexOutput
{
    var out: VertexOutput;
    let side = i32(frame.land.y);
    let window = frame.landLevels[level];
    if (window.w < 0.5 || !landShaped())
    {
        out.position = vec4f(0.0, 0.0, 2.0, 1.0);   // the square holds nothing yet: nowhere
        out.outPosition = vec3f(0.0);
        out.outLevel = level;
        return out;
    }

    // The land at the sample's place as anyone is told it (landAt): from the finest square that holds
    // the place, and passing into the next where that one ends. (Each square's triangles are kept only
    // where it is the one the land is told from: land_met.frag.wgsl.)
    let grid = vec2i(window.xy) + vec2i(i32(vertexIndex) % side, i32(vertexIndex) / side);
    let xz = vec2f(grid) * window.z;
    let land = landAt(xz);

    // (A little over the surface: between four samples the land is curved, and a triangle's flat face
    // may lie under it - the ray is to start short of the land, not in it.)
    let lifted = land.x + land.y + 0.004 * window.z + 0.002;
    let position = vec3f(xz.x, lifted, xz.y);

    // Its depth is its distance, as a share of the farthest: the camera's own far plane is far nearer than the land goes.
    let clip = frame.viewProjection * vec4f(position, 1.0);
    let away = distance(position, frame.cameraPosition.xyz);
    out.position = vec4f(clip.x, -clip.y, clip.w * saturate(away / MET_FARTHEST), clip.w);
    out.outPosition = position;
    out.outLevel = level;
    return out;
}
