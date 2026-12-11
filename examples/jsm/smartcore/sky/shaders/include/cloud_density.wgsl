#include "frame.wgsl"
#include "common.wgsl"
#include "cloud_profile.wgsl"

// WHERE the main cloud layer has cloud, and how much. Requires these samplers to be declared by
// the including shader: shapeNoise, detailNoise (sampler3D) and weatherMap (sampler2D).
//
// A "position" here is (world x, altitude above the ground, world z) in metres.
// Densities are relative: multiply by frame.cloudLayer.z to get extinction per metre.
//
// The recipe, in the spirit of Schneider's "Nubis" clouds (Horizon Zero Dawn):
//   1. low-frequency shape noise, limited by a height profile, gives a smooth "cloudiness"
//   2. high-frequency detail noise is added to and subtracted from it, which folds and tears
//      the smooth shapes at every scale down to a few metres
//   3. cloud exists where the result is above a threshold set by the weather map
//
// What makes the result look like vapour rather than a solid object is its EDGE. A real cloud's
// edge is neither a hard line nor a blur: the body thins out over a few tens of metres, that
// edge is torn at every scale, and thin filaments of vapour trail off it into the clear air.
// So here density builds up gradually above the threshold (3), the folding (2) reaches down to
// the finest detail, and outside the body there is a fringe that holds cloud only along the
// wisps of the detail noise. A fog-like halo instead of the wisps looks blurred, not soft.

// The Perlin-Worley shape noise only uses this band of its range (measured from the texture).
// Stretching it to [0, 1] makes "coverage" behave like the fraction of the layer that is cloud.
const SHAPE_FLOOR: f32 = 0.62;
const SHAPE_CEILING: f32 = 0.97;

// Range of cloudiness over which the body's density goes from nothing to BODY_DENSITY.
const EDGE_WIDTH: f32 = 0.45;
const BODY_DENSITY: f32 = 3.0;

// Well inside a cloud the water content rises several-fold. The dense core is what goes grey
// when seen from below, because little sunlight makes it through.
const CORE_START: f32 = 0.05;
const CORE_FULL: f32 = 0.80;
const CORE_DENSITY: f32 = 26.0;

// The fringe: outside the body, this far below the threshold (in cloudiness), cloud exists only
// along the detail noise's wisps. They are fat and merge into the body next to it, and thin out
// to nothing at the far end of the fringe.
const FRINGE_REACH: f32 = 0.35;
const FRINGE_DENSITY: f32 = 1.5;
const FRINGE_SOFTNESS: f32 = 0.50;  // range of the wisp noise over which a wisp's own edge fades

// A faint veil of vapour around every cloud, far thinner than the wisps.
const VEIL_REACH: f32 = 0.25;
const VEIL_DENSITY: f32 = 0.15;

// How far below the threshold there can still be any cloud at all.
const CLOUD_REACH: f32 = max(FRINGE_REACH, VEIL_REACH);

// Above this coverage the threshold falls faster, closing the gaps between clouds (overcast).
const OVERCAST_START: f32 = 0.80;
const OVERCAST_RATE: f32 = 3.0;

// Height-profile value below which cloud fades out at the top and bottom of its altitude band.
const BAND_EDGE: f32 = 0.2;

// How the detail noise's first three channels are combined (see noise_detail.comp): mostly
// irregular Perlin turbulence, which reads as cotton, plus rounded Worley cells for billows.
// Its fourth channel holds the wisps.
const DETAIL_WEIGHTS: vec3f = vec3f(0.5, 0.3, 0.2);

// Mixing several noises pulls the result towards its mean; this restores the contrast.
const DETAIL_CONTRAST: f32 = 1.6;

// The detail noise is used twice: once at its own size and once this many times smaller, for the
// finest folds. Must be a whole number so that both lookups stay continuous when the drift wraps.
const FINE_DETAIL_SCALE: f32 = 4.0;
const FINE_DETAIL_WEIGHT: f32 = 0.35;

// Detail fades out with distance once it is smaller than the steps a ray is marched in (see
// cloud_march.glsl): sampled that coarsely it would only show up as grain.
const WISP_FADE_START: f32 = 4000.0;
const WISP_FADE_END: f32 = 10000.0;
const FINE_DETAIL_FADE_START: f32 = 3000.0;
const FINE_DETAIL_FADE_END: f32 = 9000.0;
const DETAIL_FADE_START: f32 = 12000.0;
const DETAIL_FADE_END: f32 = 40000.0;

// Largest distance (m) the shape noise lookup is bent by the weather map.
const SHAPE_BEND: f32 = 800.0;

// (Not in the original.) The sheet that lies over a sky closed over: how far up the layer it begins,
// and how dense it is (as the body of a cloud is BODY_DENSITY).
// How much of the layer's height its underside rises and falls by, under a sky closed over.
const BASE_RELIEF: f32 = 0.24;

const SHEET_FROM: f32 = 0.74;
const SHEET_DENSITY: f32 = 0.9;

// What the main layer looks like in one column of sky, read from the weather map.
struct CloudColumn
{
    coverage: f32,  // 0 = clear, 1 = solid cloud
    type_: f32,     // 0 = thin flat sheet, 1 = tall cumulus
    bend: vec2f,    // offset (m) applied to the shape noise lookup
}

fn sampleCloudColumn(worldXZ: vec2f) -> CloudColumn
{
    let weather = textureSampleLevel(weatherMap, weatherMapSampler, worldXZ / frame.weather.z, 0.0);
    return CloudColumn(weather.r, weather.g, (weather.ba - 0.5) * SHAPE_BEND);
}

// Step 1: smooth cloudiness in [0, 1]. Also returns the shape's billow octaves and the height
// profile for the detail step.
fn cloudShape(position: vec3f, column: CloudColumn, heightFraction: f32, billows: ptr<function, vec3f>, profile: ptr<function, f32>) -> f32
{
    // Bending the lookup by a smooth, slowly varying offset keeps the repeating noise from
    // lining up into a visible grid.
    var lookup = position + frame.shapeDrift.xyz;
    lookup = vec3f(lookup.x + column.bend.x, lookup.y, lookup.z + column.bend.y);

    let shape = textureSampleLevel(shapeNoise, shapeNoiseSampler, lookup / frame.cloudNoise.x, 0.0);
    *billows = shape.gba;

    // Inflate the Perlin-Worley base with the Worley octaves, then stretch to the full range.
    let lumps = dot(*billows, vec3f(0.625, 0.25, 0.125));
    var cloudiness = remap(shape.r, lumps - 1.0, 1.0, 0.0, 1.0);
    cloudiness = saturate(remap(cloudiness, SHAPE_FLOOR, SHAPE_CEILING, 0.0, 1.0));

    // (Not in the original, where a layer that covers the sky has a level underside.) Under a sky closed
    // over the underside hangs in pouches, a few hundred metres across: the cloud begins higher up
    // between the lumps of the shape.
    let height = heightFraction - frame.weather.w * BASE_RELIEF * (1.0 - sstep(0.25, 0.8, lumps)) * (1.0 - 0.6 * shape.r);

    *profile = cloudHeightProfile(height, column.type_);
    return cloudiness * *profile;
}

// Step 2: the detail noise at a position.
struct CloudDetail
{
    folding: f32,  // [-0.5, 0.5]: positive removes cloud, negative adds it; averages to no change
    wisps: f32,    // [0, 1]: 1 on the axis of a wisp, falling to 0 a few metres to either side
}

// 'viewDistance' is how far the camera is, which decides how much detail is worth sampling.
fn cloudDetail(position: vec3f, heightFraction: f32, billows: vec3f, viewDistance: f32) -> CloudDetail
{
    // Push the lookup around with the shape's own billows, so the detail follows the lumps.
    let swirl = (billows - 0.5) * frame.cloudNoise.z * (1.0 - heightFraction);
    let lookup = (position + frame.detailDrift.xyz + swirl) / frame.cloudNoise.y;

    let noise = textureSampleLevel(detailNoise, detailNoiseSampler, lookup, 0.0);
    var detail = dot(noise.rgb, DETAIL_WEIGHTS);

    let fineFade = sstep(FINE_DETAIL_FADE_START, FINE_DETAIL_FADE_END, viewDistance);
    if (fineFade < 1.0)
    {
        let fine = dot(textureSampleLevel(detailNoise, detailNoiseSampler, lookup * FINE_DETAIL_SCALE, 0.0).rgb, DETAIL_WEIGHTS);
        detail = mix(detail, fine, FINE_DETAIL_WEIGHT * (1.0 - fineFade));
    }

    detail = saturate((detail - 0.5) * DETAIL_CONTRAST + 0.5);
    let foldingVisible = 1.0 - sstep(DETAIL_FADE_START, DETAIL_FADE_END, viewDistance);
    let wispsVisible = 1.0 - sstep(WISP_FADE_START, WISP_FADE_END, viewDistance);
    return CloudDetail((detail - 0.5) * foldingVisible, noise.a * wispsVisible);
}

// Step 3a: the cloudiness a column needs before it holds cloud. It falls as coverage rises, and
// drops below zero near full coverage so that the gaps close and the layer becomes a deck.
fn cloudThreshold(coverage: f32) -> f32
{
    return 1.0 - coverage - max(coverage - OVERCAST_START, 0.0) * OVERCAST_RATE;
}

// Step 3b: density from how far the cloudiness is above (positive) or below the threshold.
// From the outside in: a faint veil, the fringe of wisps, the body and its much denser core.
fn cloudDensityFromExcess(excess: f32, wisps: f32) -> f32
{
    let veil = VEIL_DENSITY * sstep(-VEIL_REACH, 0.0, excess);

    // A wisp holds cloud where its noise value is above a level that falls from 1 at the far end
    // of the fringe to 0 at the body, so wisps taper away from the cloud they come off.
    let level = saturate(-excess / FRINGE_REACH);
    let fringe = FRINGE_DENSITY * sstep(level, level + FRINGE_SOFTNESS, wisps);

    let body = sstep(0.0, EDGE_WIDTH, excess)
             * mix(BODY_DENSITY, CORE_DENSITY, sstep(CORE_START, CORE_FULL, excess));

    return veil + max(fringe, body);
}

// Density at a position, relative to frame.cloudLayer.z: BODY_DENSITY in the body of a cloud, up
// to CORE_DENSITY in its core, and a small fraction of that in the veil around it.
// 'viewDistance' is the distance from the camera in metres.
fn cloudDensity(position: vec3f, viewDistance: f32) -> f32
{
    let heightFraction = cloudHeightFraction(position.y);
    if (heightFraction <= 0.0 || heightFraction >= 1.0)
    {
        return 0.0;
    }

    let column = sampleCloudColumn(position.xz);

    // (Not in the original.) Under a sky closed over, a sheet of thin cloud lies over all of it at the top
    // of the layer, a little thicker here than there: what shows between the heaps below it is then not
    // blue sky but that sheet, white with the light that comes through it.
    // (Worked out whatever the sky: a branch here is compiled into every one of the many places this is called from.)
    let sheet = frame.weather.w * SHEET_DENSITY * (1.05 + 0.9 * column.bend.x / SHAPE_BEND)
              * sstep(SHEET_FROM, SHEET_FROM + 0.06, heightFraction) * (1.0 - sstep(0.93, 0.995, heightFraction));

    if (column.coverage < CLOUD_MIN_COVERAGE)
    {
        return sheet;
    }

    var billows: vec3f;
    var profile: f32;
    let cloudiness = cloudShape(position, column, heightFraction, &billows, &profile);
    let threshold = cloudThreshold(column.coverage);

    // Scaling by the height profile keeps the detail from creating cloud above or below the
    // band of altitudes this type of cloud occupies.
    let strength = frame.cloudLayer.w * profile;
    if (profile <= 0.0 || cloudiness + 0.5 * strength - threshold <= -CLOUD_REACH)
    {
        return sheet; // too far below the threshold for any detail to bring cloud here
    }

    let detail = cloudDetail(position, heightFraction, billows, viewDistance);
    let density = cloudDensityFromExcess(cloudiness - detail.folding * strength - threshold, detail.wisps);

    // Fade out at the top and bottom of the type's altitude band (matters once the threshold is low).
    return max(density * sstep(0.0, BAND_EDGE, profile), sheet);
}
