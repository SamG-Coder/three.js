#include "frame.wgsl"
#include "common.wgsl"
#include "atmosphere.wgsl"

// Averaging the path-traced cloud layer over frames.
//
// A new frame is blended into the image accumulated so far. Clouds drift and the camera turns, so
// "the same piece of cloud" is at a different place on screen each frame: before blending, each
// pixel works out where its cloud was a frame ago and reads the history there (reprojection).
// How much the new frame counts is decided on the CPU (Rendering/TemporalAccumulation.cs).
//
// (Only the path-traced renderer reads this, and that one is not part of the WebGPU port: no
// shader here includes this file. gl_FragCoord is the one cloud_frame_inputs.wgsl keeps.)

// Set 2, binding 2: the previous frame's accumulated cloud layer. Must match CloudPathTracePass.cs.
@group(2) @binding(2) var cloudHistory: texture_2d<f32>;
@group(2) @binding(34) var cloudHistorySampler: sampler;

// Cloud is assumed to sit at this fraction of the layer's height when working out where it was.
// Most cloud is near the base, and an error here only shifts the lookup by a fraction of a pixel.
const HISTORY_HEIGHT: f32 = 0.15;

// True if neither the camera nor the clouds moved since the previous frame.
fn nothingMoved() -> bool
{
    return all(frame.cloudMotion.xyz == vec3f(0.0))
        && all(frame.previousCameraPosition.xyz == frame.cameraPosition.xyz)
        && all(frame.previousCameraForward.xyz == frame.cameraForward.xyz)
        && all(frame.previousCameraRight == frame.cameraRight)
        && all(frame.previousCameraUp == frame.cameraUp);
}

// Screen position (0..1) at which the cloud seen along 'direction' appeared in the previous frame.
// Returns false if it was off screen or cannot be determined.
fn previousScreenPosition(origin: vec3f, direction: vec3f, uv: ptr<function, vec2f>) -> bool
{
    *uv = vec2f(0.0);

    let radius = PLANET_RADIUS + mix(frame.cloudLayer.x, frame.cloudLayer.y, HISTORY_HEIGHT);
    if (length(origin) >= radius)
    {
        return false; // only worked out for a camera below the clouds
    }

    // Where the ray meets that altitude, then where that parcel of cloud was one frame earlier,
    // measured from the previous camera position.
    let hit = origin + direction * raySphere(origin, direction, radius).y;
    let offset = hit.xz + frame.cameraPosition.xz - frame.cloudMotion.xz - frame.previousCameraPosition.xz;

    let height = sqrt(max(radius * radius - dot(offset, offset), 0.0));
    let previousCameraHeight = PLANET_RADIUS + max(frame.previousCameraPosition.y, 1.0);
    let toCloud = normalize(vec3f(offset.x, height - previousCameraHeight, offset.y));

    let ahead = dot(toCloud, frame.previousCameraForward.xyz);
    if (ahead <= 0.0)
    {
        return false;
    }

    let ndc = vec2f(
        dot(toCloud, frame.previousCameraRight.xyz) / (ahead * frame.previousCameraRight.w),
        -dot(toCloud, frame.previousCameraUp.xyz) / (ahead * frame.previousCameraUp.w));
    *uv = ndc * 0.5 + 0.5;
    return all(*uv >= vec2f(0.0)) && all(*uv <= vec2f(1.0));
}

// Blends this frame's cloud layer into the accumulated one.
fn accumulateCloudLayer(current: vec4f, origin: vec3f, direction: vec3f) -> vec4f
{
    let weight = frame.temporal.x;
    if (weight >= 1.0)
    {
        return current; // no usable history
    }

    if (nothingMoved())
    {
        // Exactly the same pixel: read it without filtering so repeated blending cannot blur it.
        return mix(textureLoad(cloudHistory, vec2i(gl_FragCoord.xy), 0), current, weight);
    }

    var uv: vec2f;
    if (!previousScreenPosition(origin, direction, &uv))
    {
        return current;
    }

    return mix(textureSampleLevel(cloudHistory, cloudHistorySampler, uv, 0.0), current, weight);
}
