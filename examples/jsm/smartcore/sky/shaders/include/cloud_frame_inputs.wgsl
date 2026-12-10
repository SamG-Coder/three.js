#include "frame.wgsl"
#include "atmosphere.wgsl"
#include "cloud_lighting.wgsl"

// Fragment-shader side of clouds.vert: the per-frame constants it computes, and the camera ray
// for the current pixel. Shared by every fragment shader that is drawn with clouds.vert.

struct CloudFrameInputs
{
    @builtin(position) gl_FragCoord: vec4f,
    @location(0) inUv: vec2f,
    @location(1) @interpolate(flat) inSunLight: vec3f,
    @location(2) @interpolate(flat) inSkyAmbient: vec3f,
    @location(3) @interpolate(flat) inGroundAmbient: vec3f,
    @location(4) @interpolate(flat) inVisibleSun: vec3f,
}

// (GLSL has a stage's inputs as globals; WGSL hands them to main(), which puts them here first
// thing with readCloudFrameInputs().)
var<private> gl_FragCoord: vec4f;
var<private> inUv: vec2f;
var<private> inSunLight: vec3f;
var<private> inSkyAmbient: vec3f;
var<private> inGroundAmbient: vec3f;
var<private> inVisibleSun: vec3f;

fn readCloudFrameInputs(inputs: CloudFrameInputs)
{
    gl_FragCoord = inputs.gl_FragCoord;
    inUv = inputs.inUv;
    inSunLight = inputs.inSunLight;
    inSkyAmbient = inputs.inSkyAmbient;
    inGroundAmbient = inputs.inGroundAmbient;
    inVisibleSun = inputs.inVisibleSun;
}

fn frameCloudLight() -> CloudLight
{
    return CloudLight(frame.sunDirection.xyz, inSunLight, inSkyAmbient, inGroundAmbient);
}

// World-space direction of the camera ray through a screen position (0,0 = top-left).
fn viewDirection(uv: vec2f) -> vec3f
{
    // Screen-space y points down in Vulkan, so flip it for the world-space up vector.
    let ndc = uv * 2.0 - 1.0;
    return normalize(frame.cameraForward.xyz
                   + ndc.x * frame.cameraRight.w * frame.cameraRight.xyz
                   - ndc.y * frame.cameraUp.w * frame.cameraUp.xyz);
}

// The camera's position relative to the planet centre, which sits directly below it.
fn cameraPlanetPosition() -> vec3f
{
    return vec3f(0.0, PLANET_RADIUS + max(frame.cameraPosition.y, 1.0), 0.0);
}
