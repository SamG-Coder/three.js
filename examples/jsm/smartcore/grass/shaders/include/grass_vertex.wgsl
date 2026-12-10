#include "blade_vertex.wgsl"

// What grass.vert and grass_grown.vert share: all of the vertex shader but where the blade's number comes from.

struct VertexOutput
{
    @builtin(position) position: vec4f,
    @location(0) outPosition: vec3f,
    @location(1) outNormal: vec3f,
    @location(2) outSide: vec3f,
    @location(3) outRibbon: vec3f,                              // x = across (-1..1), y = along (0..1), z = coverage
    @location(4) @interpolate(flat) outBaseColour: vec3f,
    @location(5) @interpolate(flat) outTipColour: vec3f,
    @location(6) @interpolate(flat) outMaterial: vec4f,         // x = tip start, y = gloss, z = glow, w = canopy height (m)
    @location(7) @interpolate(flat) outLawn: vec4f,             // the lawn where it grows: vitality, cover, vigour, thatch
    @location(8) @interpolate(flat) outGround: vec4f,           // xyz = the colour of the bare ground there (soils.wgsl), w = the ground's height (m)
};

// A blade is never drawn narrower than this many pixels; see bladeVertex().
const MIN_PIXELS: f32 = 1.2;

// One corner of one blade for the camera: 'instance' is which slot of which cell of which tile of the draw (layer.wgsl).
fn grassVertex(vertexIndex: u32, instance: u32) -> VertexOutput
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

    let pixel = distance(blade.root, frame.cameraPosition.xyz) * frame.timing.z;
    var vertex: BladeVertex;
    if (isStone(layer.kind))
    {
        vertex = stoneVertex(blade, i32(vertexIndex));
    }
    else
    {
        vertex = bladeVertex(blade, i32(vertexIndex), MIN_PIXELS * pixel);
    }

    out.position = frame.viewProjection * vec4f(vertex.position, 1.0);
    out.outPosition = vertex.position;
    out.outNormal = vertex.normal;
    out.outSide = vertex.side;
    out.outRibbon = vec3f(vertex.across, vertex.along, vertex.coverage);
    out.outBaseColour = blade.baseColour;
    out.outTipColour = blade.tipColour;
    out.outMaterial = vec4f(blade.tipStart, blade.gloss, blade.glow, blade.canopy);
    let lawn = sampleLawn(blade.root.xz, slot.cover);
    out.outLawn = vec4f(lawn.vitality, lawn.cover, lawn.vigour, lawn.thatch);
    out.outGround = vec4f(lawn.soil, blade.ground);

    // (WebGPU's clip space has y up; Vulkan's, which the rest is written for, down)
    out.position.y = -out.position.y;
    return out;
}
