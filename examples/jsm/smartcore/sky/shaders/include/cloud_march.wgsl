#include "frame.wgsl"
#include "common.wgsl"
#include "atmosphere.wgsl"
#include "cloud_density.wgsl"
#include "cloud_lighting.wgsl"

// Ray-marches the main cloud layer: a shell between two altitudes that curves with the planet,
// so clouds sink towards the horizon the way they do in a real sky.

const MAX_VIEW_STEPS: i32 = 192;

// A ray looking straight up crosses the layer in about this many steps.
const STEPS_THROUGH_LAYER: f32 = 110.0;

// Step length per metre of distance. Growing the step with distance keeps the number of samples
// roughly the same for every view angle and matches the detail a pixel can actually show.
const STEP_GROWTH: f32 = 0.004;

const MAX_CLOUD_DISTANCE: f32 = 250000.0;

struct CloudLayerResult
{
    scattered: vec3f,       // light the clouds send towards the camera
    transmittance: f32,     // fraction of the background still visible through them
    distance: f32,          // typical distance to the visible cloud (m), for aerial perspective
}

// Finds the part of the ray inside the cloud layer. 'origin' is relative to the planet centre.
fn cloudLayerSegment(origin: vec3f, direction: vec3f, tStart: ptr<function, f32>, tEnd: ptr<function, f32>) -> bool
{
    let innerRadius = PLANET_RADIUS + frame.cloudLayer.x;
    let outerRadius = PLANET_RADIUS + frame.cloudLayer.y;
    let originRadius = length(origin);

    let inner = raySphere(origin, direction, innerRadius);
    let outer = raySphere(origin, direction, outerRadius);

    if (originRadius < innerRadius)
    {
        // Below the clouds: they are hidden wherever the ground is in the way.
        if (raySphere(origin, direction, PLANET_RADIUS).x > 0.0)
        {
            return false;
        }

        *tStart = inner.y;
        *tEnd = outer.y;
    }
    else if (originRadius < outerRadius)
    {
        // Inside the layer: march until the ray leaves through the bottom or the top.
        *tStart = 0.0;
        *tEnd = select(outer.y, inner.x, inner.x > 0.0);
    }
    else
    {
        // Above the clouds.
        if (outer.x <= 0.0)
        {
            return false;
        }

        *tStart = outer.x;
        *tEnd = select(outer.y, inner.x, inner.x > 0.0);
    }

    return *tEnd > *tStart;
}

// Planet-relative point on the ray -> cloud-space position (world x, altitude, world z).
fn cloudPosition(origin: vec3f, direction: vec3f, t: f32) -> vec3f
{
    let p = origin + direction * t;
    return vec3f(frame.cameraPosition.x + p.x, length(p) - PLANET_RADIUS, frame.cameraPosition.z + p.z);
}

// 'jitter' in [0, 1) offsets the samples per pixel, trading banding for fine grain.
fn marchClouds(origin: vec3f, direction: vec3f, light: CloudLight, jitter: f32) -> CloudLayerResult
{
    var result = CloudLayerResult(vec3f(0.0), 1.0, 0.0);

    var tStart: f32;
    var tEnd: f32;
    if (!cloudLayerSegment(origin, direction, &tStart, &tEnd))
    {
        return result;
    }

    tEnd = min(tEnd, MAX_CLOUD_DISTANCE);

    let minStep = (frame.cloudLayer.y - frame.cloudLayer.x) / STEPS_THROUGH_LAYER;
    let mu = dot(direction, light.sunDirection);

    var t = tStart;
    var weight = 0.0;

    for (var i = 0; i < MAX_VIEW_STEPS && t < tEnd; i++)
    {
        let stepSize = max(minStep, t * STEP_GROWTH);
        let tSample = t + stepSize * jitter;

        let position = cloudPosition(origin, direction, tSample);
        let density = cloudDensity(position, tSample);

        if (density > 0.0)
        {
            let stepTransmittance = exp(-density * frame.cloudLayer.z * stepSize);

            // Share of the final pixel contributed by this step.
            let contribution = result.transmittance * (1.0 - stepTransmittance);
            result.scattered += contribution * cloudRadiance(position, tSample, mu, light);
            result.distance += contribution * tSample;
            weight += contribution;

            result.transmittance *= stepTransmittance;
            if (result.transmittance < 0.005)
            {
                result.transmittance = 0.0;
                break;
            }
        }

        t += stepSize;
    }

    if (weight > 0.0)
    {
        result.distance = result.distance / weight;
    }
    else
    {
        result.distance = tStart;
    }
    return result;
}

// Fraction of light that passes through the cloud layer along a ray (no lighting, fixed steps).
fn cloudTransmittance(origin: vec3f, direction: vec3f) -> f32
{
    const STEPS: i32 = 48;

    var tStart: f32;
    var tEnd: f32;
    if (!cloudLayerSegment(origin, direction, &tStart, &tEnd))
    {
        return 1.0;
    }

    let stepSize = (tEnd - tStart) / f32(STEPS);
    var density = 0.0;
    for (var i = 0; i < STEPS; i++)
    {
        let t = tStart + (f32(i) + 0.5) * stepSize;
        density += cloudDensity(cloudPosition(origin, direction, t), t);
    }

    return exp(-density * frame.cloudLayer.z * stepSize);
}
