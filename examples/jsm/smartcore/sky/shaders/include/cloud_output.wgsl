#include "common.wgsl"
#include "atmosphere.wgsl"

// The format in which a cloud layer is handed to composite.frag:
//   rgb = light arriving at the camera from the layer
//   a   = fraction of whatever is behind the layer that is still visible
// so that compositing is simply: colour = background * a + rgb.
//
// Packing a layer also puts the AIR in front of it: the air between the camera and a cloud dims
// the cloud a little and adds blue sky light of its own. That light is what tints the shaded,
// grey parts of a cloud blue-grey, and what makes distant clouds fade into the horizon.

// Samples of the air taken in front of the cloud and beyond it.
const AIR_STEPS_TO_CLOUD: i32 = 4;
const AIR_STEPS_BEYOND: i32 = 8;

// Scattering optical depth of the air (molecules + haze) along the ray between two distances.
fn airScatteringDepth(origin: vec3f, direction: vec3f, tStart: f32, tEnd: f32, steps: i32) -> vec3f
{
    var depth = vec3f(0.0);
    for (var i = 0; i < steps; i++)
    {
        // Quadratic spacing: more samples near the start, where the air usually is densest.
        let u0 = f32(i) / f32(steps);
        let u1 = f32(i + 1) / f32(steps);
        let t0 = mix(tStart, tEnd, u0 * u0);
        let t1 = mix(tStart, tEnd, u1 * u1);

        let air = sampleAtmosphere(length(origin + direction * (0.5 * (t0 + t1))) - PLANET_RADIUS);
        depth += (air.rayleigh + air.mie) * (t1 - t0);
    }
    return depth;
}

// 'scattered' is the light the clouds send towards the camera, 'transmittance' what they let
// through and 'distance' how far away they are along the ray from 'origin' (relative to the planet
// centre). 'clearSky' is the sky's radiance along the same ray with no cloud at all.
fn packCloudLayer(scattered: vec3f, transmittance: f32, distance_: f32, clearSky: vec3f, origin: vec3f, direction: vec3f) -> vec4f
{
    var distance = distance_;
    if (transmittance >= 1.0)
    {
        return vec4f(0.0, 0.0, 0.0, 1.0); // no cloud on this ray
    }

    let ground = raySphere(origin, direction, PLANET_RADIUS).x;
    let rayEnd = select(raySphere(origin, direction, ATMOSPHERE_RADIUS).y, ground, ground > 0.0);
    distance = min(distance, rayEnd);

    let airInFront = exp(-airScatteringDepth(origin, direction, 0.0, distance, AIR_STEPS_TO_CLOUD));
    let airBeyond = exp(-airScatteringDepth(origin, direction, distance, rayEnd, AIR_STEPS_BEYOND));

    // The clear sky's light is scattered towards the camera all along the ray. The share that
    // comes from in front of the cloud is the share of the ray's scattering that happens there.
    // Looking up, the air is thin enough that this is a large part of the sky's blue even for a
    // cloud only a few kilometres away.
    let skyInFront = clearSky * (1.0 - airInFront) / max(1.0 - airInFront * airBeyond, vec3f(1e-5));

    return vec4f(airInFront * scattered + skyInFront * (1.0 - transmittance), transmittance);
}
