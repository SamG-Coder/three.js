// Vertex shader of every cloud pass (cloud_march.frag, cloud_pathtrace.frag, composite.frag).
// Besides the full-screen triangle (see fullscreen.vert) it computes everything that is identical
// for every pixel, so that work runs three times per frame instead of a million times:
//   - the light reaching the cloud layer
//   - how much of the sun the camera can currently see through the clouds (drives the glare)
// include/cloud_frame_inputs.glsl is the fragment-shader side of these outputs.

#include "include/cloud_resources.wgsl"
#include "include/frame.wgsl"
#include "include/atmosphere.wgsl"
#include "include/cloud_lighting.wgsl"
#include "include/cloud_march.wgsl"

struct VertexOutput
{
    @builtin(position) gl_Position: vec4f,
    @location(0) outUv: vec2f,
    @location(1) @interpolate(flat) outSunLight: vec3f,
    @location(2) @interpolate(flat) outSkyAmbient: vec3f,
    @location(3) @interpolate(flat) outGroundAmbient: vec3f,
    @location(4) @interpolate(flat) outVisibleSun: vec3f,
}

// Half-angle of the cone the sun's visibility is averaged over. Wider than the sun itself so the
// glare swells and fades smoothly as cloud edges pass in front of it.
const VISIBILITY_CONE: f32 = 0.012;

// Sunlight reaching the camera: dimmed by the air, and by any cloud in front of the sun.
fn visibleSun(origin: vec3f, sunDirection: vec3f) -> vec3f
{
    let side = normalize(cross(sunDirection, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(sunDirection.y) < 0.99)));
    let up = cross(side, sunDirection);

    var visibility = cloudTransmittance(origin, sunDirection);
    visibility += cloudTransmittance(origin, normalize(sunDirection + side * VISIBILITY_CONE));
    visibility += cloudTransmittance(origin, normalize(sunDirection - side * VISIBILITY_CONE));
    visibility += cloudTransmittance(origin, normalize(sunDirection + up * VISIBILITY_CONE));
    visibility += cloudTransmittance(origin, normalize(sunDirection - up * VISIBILITY_CONE));

    return frame.sunIlluminance.rgb * atmosphereTransmittance(origin, sunDirection) * (visibility / 5.0);
}

@vertex
fn main(@builtin(vertex_index) gl_VertexIndex: u32) -> VertexOutput
{
    var out: VertexOutput;
    out.outUv = vec2f(f32((gl_VertexIndex << 1u) & 2u), f32(gl_VertexIndex & 2u));
    out.gl_Position = vec4f(out.outUv * 2.0 - 1.0, 0.0, 1.0);

    let light = computeCloudLight();
    out.outSunLight = light.sun;
    out.outSkyAmbient = light.skyAmbient;
    out.outGroundAmbient = light.groundAmbient;

    let origin = vec3f(0.0, PLANET_RADIUS + max(frame.cameraPosition.y, 1.0), 0.0);
    out.outVisibleSun = visibleSun(origin, light.sunDirection);

    // (WebGPU's clip space has y up; Vulkan's, which the rest is written for, down)
    out.gl_Position.y = -out.gl_Position.y;
    return out;
}
