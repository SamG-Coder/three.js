#include "common.wgsl"

// Earth's atmosphere:
//   Rayleigh scattering (air molecules)  - makes the sky blue and sunsets red
//   Mie scattering (haze, dust)          - makes the pale glow around the sun and at the horizon
//   Ozone absorption                     - deepens the blue overhead
// Coefficients follow Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering
// Technique" (2020). Positions are relative to the planet centre; all distances are metres.

const PLANET_RADIUS: f32 = 6360000.0;
const ATMOSPHERE_RADIUS: f32 = 6460000.0;

const RAYLEIGH_SCATTERING: vec3f = vec3f(5.802e-6, 13.558e-6, 33.1e-6);
const RAYLEIGH_SCALE_HEIGHT: f32 = 8000.0;

// Haze is set for a clear, dry day (a third of the "standard" hazy atmosphere).
const MIE_SCATTERING: f32 = 1.4e-6;
const MIE_ABSORPTION: f32 = 0.3e-6;
const MIE_SCALE_HEIGHT: f32 = 1200.0;
const MIE_ANISOTROPY: f32 = 0.8;

const OZONE_ABSORPTION: vec3f = vec3f(0.650e-6, 1.881e-6, 0.085e-6);
const OZONE_CENTRE: f32 = 25000.0;
const OZONE_HALF_WIDTH: f32 = 15000.0;

const GROUND_ALBEDO: vec3f = vec3f(0.20, 0.19, 0.16);

// Light that has bounced more than once, as a fraction of single scattering spread evenly over
// all directions. A cheap stand-in for a multiple-scattering lookup table.
const MULTIPLE_SCATTERING: f32 = 0.25;

const SKY_VIEW_STEPS: i32 = 32;
const TRANSMITTANCE_STEPS: i32 = 16;

struct AtmosphereSample
{
    rayleigh: vec3f,    // Rayleigh scattering coefficient (1/m)
    mie: f32,           // Mie scattering coefficient (1/m)
    extinction: vec3f,  // everything that removes light from a ray (1/m)
}

fn sampleAtmosphere(altitude: f32) -> AtmosphereSample
{
    let rayleighDensity = exp(-altitude / RAYLEIGH_SCALE_HEIGHT);
    let mieDensity = exp(-altitude / MIE_SCALE_HEIGHT);
    let ozoneDensity = max(0.0, 1.0 - abs(altitude - OZONE_CENTRE) / OZONE_HALF_WIDTH);

    var s: AtmosphereSample;
    s.rayleigh = RAYLEIGH_SCATTERING * rayleighDensity;
    s.mie = MIE_SCATTERING * mieDensity;
    s.extinction = s.rayleigh + (MIE_SCATTERING + MIE_ABSORPTION) * mieDensity + OZONE_ABSORPTION * ozoneDensity;
    return s;
}

fn rayleighPhase(mu: f32) -> f32
{
    return 3.0 / (16.0 * PI) * (1.0 + mu * mu);
}

// Cornette-Shanks phase function.
fn miePhase(mu: f32) -> f32
{
    let g = MIE_ANISOTROPY;
    let g2 = g * g;
    return 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
}

// Fraction of light that survives the trip from 'origin' out of the atmosphere along 'direction'.
// Zero if the planet is in the way.
fn atmosphereTransmittance(origin: vec3f, direction: vec3f) -> vec3f
{
    if (raySphere(origin, direction, PLANET_RADIUS).x > 0.0)
    {
        return vec3f(0.0);
    }

    let tMax = raySphere(origin, direction, ATMOSPHERE_RADIUS).y;
    if (tMax <= 0.0)
    {
        return vec3f(1.0);
    }

    var opticalDepth = vec3f(0.0);
    for (var i = 0; i < TRANSMITTANCE_STEPS; i++)
    {
        // Quadratic spacing: more samples near the start, where the air is densest.
        let u0 = f32(i) / f32(TRANSMITTANCE_STEPS);
        let u1 = f32(i + 1) / f32(TRANSMITTANCE_STEPS);
        let t0 = tMax * u0 * u0;
        let t1 = tMax * u1 * u1;

        let p = origin + direction * (0.5 * (t0 + t1));
        opticalDepth += sampleAtmosphere(length(p) - PLANET_RADIUS).extinction * (t1 - t0);
    }

    return exp(-opticalDepth);
}

// Radiance of the clear sky (no clouds, no sun disc) seen from 'origin' along 'direction'.
// Rays that reach the ground return the sunlit ground seen through the air in between.
fn skyRadiance(origin: vec3f, direction: vec3f, sunDirection: vec3f, sunIlluminance: vec3f) -> vec3f
{
    let ground = raySphere(origin, direction, PLANET_RADIUS);
    let hitsGround = ground.x > 0.0;
    let tMax = select(raySphere(origin, direction, ATMOSPHERE_RADIUS).y, ground.x, hitsGround);
    if (tMax <= 0.0)
    {
        return vec3f(0.0);
    }

    let mu = dot(direction, sunDirection);
    let phaseR = rayleighPhase(mu);
    let phaseM = miePhase(mu);

    var radiance = vec3f(0.0);
    var transmittance = vec3f(1.0);

    for (var i = 0; i < SKY_VIEW_STEPS; i++)
    {
        let u0 = f32(i) / f32(SKY_VIEW_STEPS);
        let u1 = f32(i + 1) / f32(SKY_VIEW_STEPS);
        let t0 = tMax * u0 * u0;
        let t1 = tMax * u1 * u1;
        let stepSize = t1 - t0;

        let p = origin + direction * (0.5 * (t0 + t1));
        let air = sampleAtmosphere(length(p) - PLANET_RADIUS);
        let sunTransmittance = atmosphereTransmittance(p, sunDirection);

        let single = air.rayleigh * phaseR + air.mie * phaseM;
        let multiple = (air.rayleigh + air.mie) * (MULTIPLE_SCATTERING / (4.0 * PI));
        let inScattered = sunIlluminance * sunTransmittance * (single + multiple);

        // Integrate the in-scattered light over the step analytically (stays stable for long steps).
        let stepTransmittance = exp(-air.extinction * stepSize);
        radiance += transmittance * inScattered * (1.0 - stepTransmittance) / max(air.extinction, vec3f(1e-9));
        transmittance *= stepTransmittance;
    }

    if (hitsGround)
    {
        let p = origin + direction * tMax;
        let normal = normalize(p);
        let sunAtGround = sunIlluminance * atmosphereTransmittance(p + normal, sunDirection);
        radiance += transmittance * GROUND_ALBEDO / PI * sunAtGround * max(dot(normal, sunDirection), 0.0);
    }

    return radiance;
}
