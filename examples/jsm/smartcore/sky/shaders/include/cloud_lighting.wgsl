#include "frame.wgsl"
#include "common.wgsl"
#include "atmosphere.wgsl"
#include "sky_view.wgsl"
#include "cloud_density.wgsl"

// HOW cloud is lit. Requires the skyView sampler2D (plus everything cloud_density.glsl needs).
//
// Seen from below with the sun above, a cloud is brightest where it is thin (sunlight passes
// straight through and is scattered forwards) and grey where it is thick (little sunlight reaches
// the base, which is then lit mostly by light bounced off the ground). The pieces below reproduce
// exactly that: Beer-Lambert attenuation towards the sun, a strongly forward phase function, an
// approximation of multiple scattering, and a two-sided ambient term.

// Samples taken towards the sun for every lit sample on a view ray. Each step is longer than the
// last, so nearby cloud is resolved finely and the eight steps together still reach about 1.3 km.
const LIGHT_STEPS: i32 = 8;
const LIGHT_FIRST_STEP: f32 = 24.0; // metres
const LIGHT_STEP_GROWTH: f32 = 1.5;

// Light samples are evaluated as if at least this far away, which skips the finest (and most
// expensive) detail layer: it is too small to matter for shadows.
const LIGHT_DETAIL_DISTANCE: f32 = 12000.0;

// Multiple scattering, approximated as a series of "octaves" (Wrenninge 2013; Hillaire 2016).
// Each extra bounce is less directional and reaches deeper into the cloud, but keeps most of its
// energy because water droplets absorb almost nothing. That retained energy is what makes clouds
// brilliant white rather than grey.
const SCATTERING_OCTAVES: i32 = 6;
const OCTAVE_ENERGY: f32 = 0.6;        // energy kept per bounce
const OCTAVE_PENETRATION: f32 = 0.3;   // optical depth seen by each bounce, relative to the last
const OCTAVE_SPREAD: f32 = 0.5;        // directionality of each bounce, relative to the last

// Share of the light a droplet scatters into its broad forward lobe (the rest goes backwards).
const FORWARD_WEIGHT: f32 = 0.55;

// The aureole lobe of the phase function: how tightly it points forwards, and its share of the light.
const AUREOLE_SHARPNESS: f32 = 0.96;
const AUREOLE_WEIGHT: f32 = 0.08;

// Iridescence appears between these angles from the sun (degrees).
const IRIDESCENCE_INNER: f32 = 3.0;
const IRIDESCENCE_OUTER: f32 = 24.0;
const IRIDESCENCE_STRENGTH: f32 = 0.18;
const IRIDESCENCE_BANDS_PER_DEGREE: f32 = 0.07;
const IRIDESCENCE_BANDS_PER_DEPTH: f32 = 0.9;

// How much of the sky / ground light a cloud still receives on the side facing away from it.
const AMBIENT_FAR_SIDE: f32 = 0.3;

// Light arriving at the cloud layer. It is the same for every pixel, so clouds.vert computes it
// once per frame and hands it to the fragment shader.
struct CloudLight
{
    sunDirection: vec3f,
    sun: vec3f,            // sunlight that has made it down to the clouds
    skyAmbient: vec3f,     // average radiance of the sky above
    groundAmbient: vec3f,  // average radiance from below: the sunlit ground and the air above it
}

fn computeCloudLight() -> CloudLight
{
    var light: CloudLight;
    light.sunDirection = frame.sunDirection.xyz;

    let layerCentre = 0.5 * (frame.cloudLayer.x + frame.cloudLayer.y);
    light.sun = frame.sunIlluminance.rgb
              * atmosphereTransmittance(vec3f(0.0, PLANET_RADIUS + layerCentre, 0.0), light.sunDirection);

    // Average the sky from the zenith and four directions 30 degrees above the horizon.
    var sky = textureSampleLevel(skyView, skyViewSampler, skyViewUv(vec3f(0.0, 1.0, 0.0)), 0.0).rgb * 0.36;
    sky += textureSampleLevel(skyView, skyViewSampler, skyViewUv(vec3f(0.866, 0.5, 0.0)), 0.0).rgb * 0.16;
    sky += textureSampleLevel(skyView, skyViewSampler, skyViewUv(vec3f(-0.866, 0.5, 0.0)), 0.0).rgb * 0.16;
    sky += textureSampleLevel(skyView, skyViewSampler, skyViewUv(vec3f(0.0, 0.5, 0.866)), 0.0).rgb * 0.16;
    sky += textureSampleLevel(skyView, skyViewSampler, skyViewUv(vec3f(0.0, 0.5, -0.866)), 0.0).rgb * 0.16;
    light.skyAmbient = sky;

    // The ground reflects sunlight (less of it under more cloud) and skylight back up.
    let sunAtGround = frame.sunIlluminance.rgb
                    * atmosphereTransmittance(vec3f(0.0, PLANET_RADIUS + 1.0, 0.0), light.sunDirection)
                    * max(light.sunDirection.y, 0.0);
    let cloudShade = 1.0 - 0.6 * frame.weather.x;
    light.groundAmbient = GROUND_ALBEDO / PI * (sunAtGround * cloudShade + PI * sky);

    // So does the air under the clouds: it scatters as much blue light up as it scatters down.
    // Its share of the sky's light is the share of the atmosphere that lies below the cloud base.
    light.groundAmbient += sky * (1.0 - exp(-frame.cloudLayer.x / RAYLEIGH_SCALE_HEIGHT));

    return light;
}

// (Not in the original.) Light that has lost its direction gets through cloud of optical depth d as
// 1 / (1 + DIFFUSE_DEPTH * d): half of it through a depth of 1 / DIFFUSE_DEPTH. And how much of the
// sunlight scattered straight towards the eye is still counted under a sky closed over, where most of
// that is in the light above already.
const DIFFUSE_DEPTH: f32 = 0.11;
const CLOSED_SUN: f32 = 0.35;

// (Share of the sunlight falling on a cloud that comes out of its base as soft white light: frame.groundLight.w.
// In the original always 0.25.)

// (Not in the original.) The light in the air under a sky closed over, as the radiance of a white card
// lying in it: what comes down through the layer, and what the ground gives back of that.
fn lightUnderCloud(light: CloudLight) -> vec3f
{
    // (the sun's light, gone white in the cloud, and the blue of the sky above it that comes through with it)
    let down = dot(light.sun, vec3f(0.2126, 0.7152, 0.0722)) * max(light.sunDirection.y, 0.0) * frame.groundLight.w / PI + light.skyAmbient * 0.45;
    return down * (1.0 + GROUND_ALBEDO);
}

fn henyeyGreenstein(mu: f32, g: f32) -> f32
{
    let g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
}

// Cloud droplets scatter mostly forwards, with a weaker lobe backwards and a very narrow, very
// bright spike almost straight ahead (the aureole: the white glow of thin cloud in front of the
// sun). 'spread' < 1 flattens all three lobes; it is used for the multiple-scattering octaves.
fn cloudPhase(mu: f32, spread: f32) -> f32
{
    let broad = mix(henyeyGreenstein(mu, -0.25 * spread), henyeyGreenstein(mu, 0.8 * spread), FORWARD_WEIGHT);
    return mix(broad, henyeyGreenstein(mu, AUREOLE_SHARPNESS * spread), AUREOLE_WEIGHT);
}

// Iridescence: the pastel pink, green and yellow fringes on thin cloud near the sun. Sunlight
// diffracts around droplets of similar size, and each colour is deflected by a different angle.
// The colour therefore depends on the angle from the sun and on droplet size; optical depth
// stands in for size here, so the bands follow the contours of a cloud's thin edges as they do
// in the sky. Returns a tint that averages to white.
fn iridescence(mu: f32, opticalDepth: f32) -> vec3f
{
    let angle = degrees(acos(clamp(mu, -1.0, 1.0)));
    let nearSun = sstep(IRIDESCENCE_INNER, IRIDESCENCE_INNER + 5.0, angle)
                * (1.0 - sstep(IRIDESCENCE_OUTER - 12.0, IRIDESCENCE_OUTER, angle));
    let thin = exp(-1.5 * opticalDepth); // multiple scattering washes the colours out of thick cloud

    let band = angle * IRIDESCENCE_BANDS_PER_DEGREE + opticalDepth * IRIDESCENCE_BANDS_PER_DEPTH;
    let spectrum = 1.0 + cos(2.0 * PI * (band + vec3f(0.0, 0.33, 0.67)));

    return mix(vec3f(1.0), spectrum, IRIDESCENCE_STRENGTH * nearSun * thin);
}

// Optical depth of cloud between a position and the sun.
fn sunOpticalDepth(position: vec3f, sunDirection: vec3f, viewDistance: f32) -> f32
{
    var density = 0.0;
    var stepSize = LIGHT_FIRST_STEP;
    var travelled = 0.0;

    for (var i = 0; i < LIGHT_STEPS; i++)
    {
        // Light samples keep the detail: variations in how much cloud lies between a point and
        // the sun are what mottle a cloud with light and shade instead of a smooth gradient.
        let p = position + sunDirection * (travelled + 0.5 * stepSize);
        density += cloudDensity(p, max(viewDistance, LIGHT_DETAIL_DISTANCE)) * stepSize;
        travelled += stepSize;
        stepSize *= LIGHT_STEP_GROWTH;
    }

    return density * frame.cloudLayer.z;
}

// Sunlight scattered towards the viewer, per unit of sunlight, after travelling through
// 'opticalDepth' of cloud. 'mu' is the cosine of the angle between the view ray and the sun.
fn sunScattering(opticalDepth: f32, mu: f32) -> f32
{
    var scattering = 0.0;
    var energy = 1.0;
    var penetration = 1.0;
    var spread = 1.0;
    for (var i = 0; i < SCATTERING_OCTAVES; i++)
    {
        scattering += energy * cloudPhase(mu, spread) * exp(-opticalDepth * penetration);
        energy *= OCTAVE_ENERGY;
        penetration *= OCTAVE_PENETRATION;
        spread *= OCTAVE_SPREAD;
    }
    return scattering;
}

// Sky light from above and ground light from below; each fades towards the far side of the cloud.
fn cloudAmbient(heightFraction: f32, light: CloudLight) -> vec3f
{
    let h = saturate(heightFraction);
    return 0.5 * (light.skyAmbient * mix(AMBIENT_FAR_SIDE, 1.0, h) + light.groundAmbient * mix(1.0, AMBIENT_FAR_SIDE, h));
}

// Radiance leaving a point inside the cloud towards the viewer.
fn cloudRadiance(position: vec3f, viewDistance: f32, mu: f32, light: CloudLight) -> vec3f
{
    let opticalDepth = sunOpticalDepth(position, light.sunDirection, viewDistance);
    let sunlight = light.sun * sunScattering(opticalDepth, mu) * iridescence(mu, opticalDepth);
    let open = sunlight + cloudAmbient(cloudHeightFraction(position.y), light);

    // (Not in the original.) Under a sky closed over, no part of the layer's underside sees the sky or
    // sunlit ground: what lights it is the light that has come down through the cloud above it - scattered
    // so often that it has no direction left, and the less of it the more cloud it came through - and the
    // little the shaded ground gives back. So the heaps are dark underneath and the thin places bright.
    let above = (vec3f(dot(light.sun, vec3f(0.2126, 0.7152, 0.0722))) * max(light.sunDirection.y, 0.0) / PI + light.skyAmbient) / (1.0 + DIFFUSE_DEPTH * opticalDepth);
    let below = GROUND_ALBEDO * lightUnderCloud(light);
    let closed = 0.5 * (above + below) + sunlight * CLOSED_SUN;
    return mix(open, closed, frame.weather.w);
}
