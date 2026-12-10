#include "frame.wgsl"
#include "common.wgsl"
#include "atmosphere.wgsl"
#include "cloud_lighting.wgsl"

// The high cloud layer: a single thin sheet far above the main clouds, drawn from 2D noise
// instead of being ray-marched. It carries two kinds of cloud:
//   cirrus       - long fibrous streaks
//   cirrocumulus - fields of small regular ripples ("mackerel sky")
// Requires the planarNoise sampler2D (channels documented in noise_planar.comp).
//
// Every lookup uses a whole-number multiple of the base UV, so the pattern repeats exactly once
// per frame.highClouds.w metres and its drift can be wrapped at that distance.

const FIELD_FREQUENCY: f32 = 3.0;
const FIBRE_FREQUENCY: vec2f = vec2f(3.0, 14.0);  // stretched ~5:1 to make streaks
const RIPPLE_FREQUENCY: f32 = 12.0;               // x 32 noise cells per repeat = cloudlets ~230 m across
const CIRRUS_OPTICAL_DEPTH: f32 = 0.30;
const RIPPLE_OPTICAL_DEPTH: f32 = 0.22;

struct HighCloudResult
{
    scattered: vec3f,
    transmittance: f32,
    distance: f32,
}

// Turns broad noise (mean 0.5) into soft-edged patches covering more of the sky as 'amount' rises.
fn patchMask(noise: f32, amount: f32) -> f32
{
    let threshold = mix(0.78, 0.30, amount);
    return sstep(threshold, threshold + 0.14, noise) * step(0.001, amount);
}

fn shadeHighClouds(origin: vec3f, direction: vec3f, light: CloudLight) -> HighCloudResult
{
    var result = HighCloudResult(vec3f(0.0), 1.0, 0.0);

    let cirrusAmount = frame.highClouds.y;
    let rippleAmount = frame.highClouds.z;
    if (cirrusAmount + rippleAmount <= 0.0 || raySphere(origin, direction, PLANET_RADIUS).x > 0.0)
    {
        return result;
    }

    let shellRadius = PLANET_RADIUS + frame.highClouds.x;
    if (length(origin) >= shellRadius)
    {
        return result; // the camera is above the sheet
    }

    let t = raySphere(origin, direction, shellRadius).y;
    let hit = origin + direction * t;
    let uv = (frame.cameraPosition.xz + hit.xz + frame.highDrift.xy) / frame.highClouds.w;

    // Two scales of broad noise decide where each kind of cloud appears, and bend the patterns
    // a little so that streaks are not ruler-straight.
    let regions = textureSampleLevel(planarNoise, planarNoiseSampler, uv, 0.0);                                         // tens of km
    let fields = textureSampleLevel(planarNoise, planarNoiseSampler, uv * FIELD_FREQUENCY + vec2f(0.31, 0.67), 0.0);    // several km
    let warped = uv + (fields.ra - 0.5) * 0.02;

    let fibres = textureSampleLevel(planarNoise, planarNoiseSampler, warped * FIBRE_FREQUENCY, 0.0).b;
    let cirrus = patchMask(regions.r, cirrusAmount) * sstep(0.42, 0.75, fibres);

    // Ripples come in fields a few km across, broken into smaller clumps. Only the centre of
    // each noise cell becomes a cloudlet, which leaves blue between them.
    let cells = textureSampleLevel(planarNoise, planarNoiseSampler, warped * RIPPLE_FREQUENCY, 0.0).g;
    let rippleField = patchMask(mix(regions.a, fields.r, 0.6), rippleAmount) * sstep(0.32, 0.56, fields.b);
    let ripples = rippleField * sstep(0.45, 0.95, cells);

    // A slanted view passes through more of the sheet.
    let slant = 1.0 / max(dot(direction, normalize(hit)), 0.2);
    let opticalDepth = (cirrus * CIRRUS_OPTICAL_DEPTH + ripples * RIPPLE_OPTICAL_DEPTH) * slant;

    // Thin enough that the sheet does not shadow itself.
    let mu = dot(direction, light.sunDirection);
    let radiance = light.sun * sunScattering(0.0, mu) + 0.5 * light.skyAmbient;

    result.transmittance = exp(-opticalDepth);
    result.scattered = radiance * (1.0 - result.transmittance);
    result.distance = t;
    return result;
}
