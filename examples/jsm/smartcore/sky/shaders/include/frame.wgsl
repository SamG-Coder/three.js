// Per-frame data, set 0 / binding 0, available to every shader.
// Mirrors Rendering/FrameUniforms.cs (SceneUniforms followed by TemporalUniforms) - keep them in
// sync, field for field (std140, vec4 members only).
struct FrameUniforms
{
    // ---- Scene: what the sky looks like right now ----

    // Camera
    cameraPosition: vec4f,  // xyz = position (m)
    cameraRight: vec4f,     // xyz = right,   w = tan(fovY / 2) * aspect
    cameraUp: vec4f,        // xyz = up,      w = tan(fovY / 2)
    cameraForward: vec4f,   // xyz = forward
    resolution: vec4f,      // xy = size in pixels, zw = 1 / size
    timing: vec4f,          // x = simulation time (s)

    // Sun
    sunDirection: vec4f,    // xyz = unit vector towards the sun
    sunIlluminance: vec4f,  // rgb = sunlight above the atmosphere

    // Main cloud layer
    cloudLayer: vec4f,      // x = base altitude (m), y = top altitude (m), z = extinction at full density (1/m), w = erosion strength
    cloudNoise: vec4f,      // x = shape noise tile (m), y = detail noise tile (m), z = detail distortion (m)
    shapeDrift: vec4f,      // xyz = offset of the shape noise (m)
    detailDrift: vec4f,     // xyz = offset of the detail noise (m)

    // Weather map
    weather: vec4f,         // x = coverage, y = cloud type, z = map tile (m),
                            // w = (not in the original) how closed the sky is, 0 to 1: under a sky closed over, no column is without cloud, and the air below it is in its shade
    coverageDrift: vec4f,   // xy = offset of coverage field A, zw = offset of coverage field B (map tiles)

    // High cloud layer
    highClouds: vec4f,      // x = altitude (m), y = cirrus amount, z = ripple amount, w = pattern tile (m)
    highDrift: vec4f,       // xy = offset of the high cloud pattern (m)

    // Ground light maps (see ground_light.comp)
    groundLight: vec4f,     // xy = world position of the maps' centre (m), z = length of their side (m),
                            // w = share of the sunlight falling on a cloud that comes out of its base as soft white light

    // ---- Temporal: how this frame relates to the previous one ----

    previousCameraPosition: vec4f,  // as cameraPosition, one frame ago
    previousCameraRight: vec4f,
    previousCameraUp: vec4f,
    previousCameraForward: vec4f,
    cloudMotion: vec4f,     // xyz = how far the clouds have moved since the previous frame (m)
    temporal: vec4f,        // x = weight of this frame in the accumulated image (1 = no usable history), y = frame number
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
