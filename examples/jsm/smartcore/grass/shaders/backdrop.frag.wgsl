// Everything behind the blades: the ground, water on it, and above the land the sky. Drawn as one
// screen-covering triangle; each pixel follows its own view ray down to the ground - the plane
// y = 0, or the land the lawn is handed (include/land.wgsl), which the ray steps over until it
// passes under it. The ray gives the ground position exactly, which interpolating across polygons
// would not, and at this scale a fraction of a millimetre shows.
// The sky is not drawn here: it arrives as a finished picture (include/daylight.wgsl) and is
// copied wherever the ground is not.

#include "include/ground.wgsl"
#include "include/paving.wgsl"
#include "include/worked.wgsl"
#include "include/far_tiles.wgsl"
#include "include/follow_ray.wgsl"

// (Not in the original.) How far each block of REACH_BLOCK pixels each way can follow its rays before any
// of them comes near the land (reach.frag.wgsl): where a pixel's own ray starts stepping from.
@group(3) @binding(4) var reach: texture_2d<f32>;

// (Not in the original.) How far off each pixel's ray meets the land drawn as triangles
// (land_met.vert.wgsl), 0 where it meets none: where the ray starts stepping from, if it can.
@group(3) @binding(5) var landMet: texture_2d<f32>;

struct FragmentOutput
{
    @location(0) outColour: vec4f,
    @builtin(frag_depth) fragDepth: f32,
};

// (Not in the original, where ground past the camera's far plane has the sky's depth, 1.) The depth of
// the farthest ground: just short of the sky's, by which whoever reads the depth tells the two apart -
// the picture is gathered over the frames where there is ground, and not where there is sky (TemporalPass),
// and far hills taken for sky shook with the fraction of a pixel the camera is moved by each frame.
const FARTHEST_GROUND_DEPTH: f32 = 0.9999999;

// Distance (m) over which the air fades the lawn into the haze. What it fades into is the sky
// picture's own idea of the ground at that pixel: far-off land seen through the same air.
const HAZE_DISTANCE: f32 = 6000.0;

// On land the far hills and mountains are seen through more air than the flat lawn ever is: on a
// clear day a range 20 km off is still a range, bluer and paler, not the sky. (Judged, not measured.)
// What they fade into is the sky without its clouds (daylight.wgsl, clearSkyIn): the clouds are behind them.
const LAND_HAZE_DISTANCE: f32 = 16000.0;

// (Not in the original, where the air is as thick at a mountain's top as at its foot.) A haze lies
// in the low air besides, thinning with height: the plains and the feet of the hills go pale with
// distance sooner than the tops, which stand out of it.
const MIST_DISTANCE: f32 = 14000.0;  // how far one sees through it along the ground (m)
const MIST_HEIGHT: f32 = 450.0;      // the height over which it thins to a third (m)

// (Not in the original, where it is always the sky without its clouds.) What far land fades into through
// the air: the blue of the sky that way on a clear day; under a sky closed over (frame.water.y), the grey
// light that comes down through the cloud, which is all that lights the air.
fn airTowards(direction: vec3f) -> vec3f
{
    let clear = clearSkyIn(direction);
    if (frame.water.y <= 0.0 || (frame.capture.x > 0.5 && frame.bake.z > 0.5))
    {
        return clear;
    }

    return mix(clear, daylightAt(frame.cameraPosition.xz).sky, frame.water.y);
}

// How much of what lies 'along' metres off, at 'there', comes through the air from 'eye'.
fn throughAir(eye: vec3f, there: vec3f, along: f32) -> f32
{
    // The mist between the two heights, evened out along the way.
    let a = max(eye.y, 0.0) / MIST_HEIGHT;
    let b = max(there.y, 0.0) / MIST_HEIGHT;
    let span = b - a;
    var mist = exp(-a);
    if (abs(span) > 1e-3)
    {
        mist = (exp(-a) - exp(-b)) / span;
    }

    return exp(-along / LAND_HAZE_DISTANCE - along * mist / MIST_DISTANCE);
}

// ---- Water ----

// How quickly water takes each colour out of the light that passes through it (1/m): red first -
// frame.waterAbsorbs. Clear water: 0.48, 0.14, 0.10 (the original: 0.60, 0.30, 0.32 - which leaves deep
// water grey rather than blue-green). A stream in spate, full of silt: some sevens, and a hand's depth hides its bed.

// The colour of the light the water itself scatters back (as a share of the light arriving): what a
// deep lake looks like when nothing of its bed shows - frame.waterBody. Clear water: 0.010, 0.028, 0.032
// (the original: 0.020, 0.026, 0.018); silt gives back a good deal more, and brown.

// How much darker the bed is than the same ground dry.
const WET_BED: f32 = 0.45;

// How rough its surface is: the power of the highlight the sun makes on it.
const WATER_SMOOTH: f32 = 260.0;

// (Not in the original, which takes the light of the whole sky for it: one grey for every direction.)
// The sky in a direction the camera's picture does not reach: the blue of the sky that way, without
// its clouds, and the light of the whole sky for what the clouds add.
fn skyOutOfPicture(direction: vec3f, light: Daylight) -> vec3f
{
    // (Under a sky closed over there is no blue to see that way, frame.water.y, but cloud: lighter here,
    // darker there, as the cloud in the picture is - which is what shows the ripples of water looked down on.)
    if (frame.water.y > 0.0)
    {
        let over = direction.xz / max(direction.y, 0.15);
        let cloud = textureSampleLevel(noiseMap, noiseMapSampler, over * 0.11 + 0.37, 0.0).r;
        let heaps = textureSampleLevel(noiseMap, noiseMapSampler, over * 0.031 + 0.71, 0.0).g;
        let closed = light.sky * (0.3 + 1.6 * sstep(0.3, 0.75, 0.6 * cloud + 0.4 * heaps));
        return mix(mix(light.sky, clearSkyIn(direction), 0.6), closed, frame.water.y);
    }

    return mix(light.sky, clearSkyIn(direction), 0.6);
}

// (Not in the original, whose water mirrors the sky alone.) Where a ray leaving the water meets the
// land again - a bank, a hill across a lake: how far along it (m). A coarser search than the one
// for the picture itself: a mirror image in rippled water need not be exact.
fn mirroredLand(from_: vec3f, direction: vec3f, along: ptr<function, f32>) -> bool
{
    let highest = frame.land.w + 1.0;
    var t = 0.0;
    var gap = 0.05;
    for (var n = 0; n < 96; n++)
    {
        let next = t + max(gap * 0.6, 0.05 * t + 0.3);
        let there = from_ + direction * next;
        if (next > 12000.0 || there.y > highest)
        {
            return false;
        }

        let nextGap = there.y - landAt(there.xz).x;
        if (nextGap < 0.0)
        {
            *along = t + (next - t) * gap / max(gap - nextGap, 1e-6);
            return true;
        }

        t = next;
        gap = nextGap;
    }

    return false;
}

// The sky as the camera's picture shows it in a direction, where the picture reaches; otherwise
// the light of the whole sky, which is near enough for a glance into water.
fn skyInDirection(direction: vec3f, light: Daylight) -> vec3f
{
    // (In a far tile's picture drawn under a light of its own, the sky's picture is no part of that light.)
    if (frame.capture.x > 0.5 && frame.bake.z > 0.5)
    {
        return light.sky;
    }

    let clip = frame.viewProjection * vec4f(frame.cameraPosition.xyz + direction * 1000.0, 1.0);
    if (clip.w > 0.0 && direction.y > 0.0)
    {
        let uv = clip.xy / clip.w * 0.5 + 0.5;
        let inside = min(uv, 1.0 - uv);
        let shown = sstep(0.0, 0.08, min(inside.x, inside.y));
        if (shown > 0.0)
        {
            return mix(skyOutOfPicture(direction, light), textureSampleLevel(skyImage, skyImageSampler, uv, 0.0).rgb, shown);
        }
    }

    return skyOutOfPicture(direction, light);
}

// The height of the water's surface over its level (m) at a spot, as far as a pixel that covers
// 'footprint' metres of it can see: four sizes of wave, each a sheet of the lawn's noise turned its own
// way, stretched to its own size and carried its own way by the wind.
fn waveSheet(xz: vec2f, turn: f32, size: f32, carried: f32) -> vec2f
{
    let c = cos(turn);
    let s = sin(turn);
    let at = xz + frame.windDrift.xy * carried;
    return vec2f(c * at.x - s * at.y, s * at.x + c * at.y) / size;
}

fn waterHeight(xz: vec2f, footprint: f32) -> f32
{
    // (size of a sheet, m; the waves on it are a quarter, a sixteenth or a sixty-fourth of that across)
    let swell = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 0.30, 41.0, 0.50), 0.0).r - 0.5;
    let waves = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, -0.55, 23.0, 0.35), 0.0).g - 0.5;
    let ripples = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 1.02, 7.3, -0.22), 0.0).g - 0.5;
    let fine = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 2.15, 9.7, 0.60), 0.0).a - 0.5;

    return 0.060 * swell
         + 0.022 * waves * (1.0 - sstep(0.7, 2.8, footprint))
         + 0.008 * ripples * (1.0 - sstep(0.22, 0.9, footprint))
         + 0.0022 * fine * (1.0 - sstep(0.07, 0.3, footprint));
}

// ---- Running water (not in the original, whose water all stands still) ----

// Which way a stream runs at a spot and how fast (xy; m/s), and how much it runs over shallows there (z; 0
// to 1): told from its surface, which falls the way it runs - and falls most where it is shallow and quick.
fn waterFlow(xz: vec2f, depth: f32) -> vec3f
{
    if (frame.water.x <= 0.0)
    {
        return vec3f(0.0);
    }

    let e = max(2.0 * landSpacing(xz), 0.4);
    let a = landWithBank(xz + vec2f(e, 0.0));
    let b = landWithBank(xz - vec2f(e, 0.0));
    let c = landWithBank(xz + vec2f(0.0, e));
    let d = landWithBank(xz - vec2f(0.0, e));
    let fall = vec2f((a.x + a.y) - (b.x + b.y), (c.x + c.y) - (d.x + d.y)) / (2.0 * e);
    let steep = length(fall);
    if (steep < 2e-4 || steep > 0.2)
    {
        return vec3f(0.0);   // (level water; or a spot the banks' surface is not told of)
    }

    let quick = sstep(0.006, 0.013, steep);
    // (slower against the banks, where it is a finger deep)
    let speed = frame.water.x * (0.6 + 1.3 * quick) * (0.25 + 0.75 * depth / (depth + 0.05));
    return vec3f(-fall / steep * speed, quick);
}

// The ripples of running water, as high as they stand (m): some stand where they are, over what lies on
// the bed, and the rest go with the water.
fn streamSheet(xz: vec2f, footprint: f32, rough: f32) -> f32
{
    let broad = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 0.41, 3.1, 0.0), 0.0).r - 0.5;
    let small = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, -0.83, 3.7, 0.0), 0.0).g - 0.5;
    let fine = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 1.37, 4.9, 0.0), 0.0).a - 0.5;
    let boils = textureSampleLevel(noiseMap, noiseMapSampler, waveSheet(xz, 2.3, 9.5, 0.0), 0.0).r - 0.5;
    return (0.07 * boils * (1.0 - sstep(0.8, 3.0, footprint))
          + 0.05 * broad * (1.0 - sstep(0.25, 1.0, footprint))
          + 0.024 * small * (1.0 - sstep(0.07, 0.3, footprint))
          + 0.007 * fine * (1.0 - sstep(0.025, 0.1, footprint))) * rough;
}

// How long the water is followed before the ripples that go with it are laid out afresh (s). They are laid
// out twice, half that time apart, and one fades in as the other fades out: carried further, a pattern
// would be pulled out of shape where the stream turns or quickens.
const FLOW_TURN: f32 = 2.6;

fn streamHeight(xz: vec2f, footprint: f32, flow: vec3f) -> f32
{
    let rough = 0.55 + 1.3 * flow.z;
    // (each spot at its own moment of the turn, so that the whole stream does not pulse as one)
    let own = textureSampleLevel(noiseMap, noiseMapSampler, xz / 37.0, 0.0).g;
    let turn = frame.timing.x / FLOW_TURN + own * 2.0;
    let first = fract(turn);
    let second = fract(turn + 0.5);
    let carried = streamSheet(xz - flow.xy * FLOW_TURN * (first - 0.5), footprint, rough) * (1.0 - abs(2.0 * first - 1.0))
                + streamSheet(xz + vec2f(1.9, 3.3) - flow.xy * FLOW_TURN * (second - 0.5), footprint, rough) * (1.0 - abs(2.0 * second - 1.0));
    let standing = streamSheet(xz * 1.31 + vec2f(7.7, 2.1), footprint, rough);
    return 0.75 * carried + 0.5 * standing;
}

// The white of broken water, 0 to 1: where the stream runs quick over its shallows, in streaks the water carries.
fn streamFoam(xz: vec2f, footprint: f32, flow: vec3f) -> f32
{
    if (flow.z <= 0.0 || frame.water.z <= 0.0)
    {
        return 0.0;
    }

    let turn = frame.timing.x / FLOW_TURN + textureSampleLevel(noiseMap, noiseMapSampler, xz / 37.0, 0.0).g * 2.0;
    let first = fract(turn);
    let second = fract(turn + 0.5);
    let a = textureSampleLevel(noiseMap, noiseMapSampler, (xz - flow.xy * FLOW_TURN * (first - 0.5)) / 5.3, 0.0);
    let b = textureSampleLevel(noiseMap, noiseMapSampler, (xz + vec2f(1.9, 3.3) - flow.xy * FLOW_TURN * (second - 0.5)) / 5.3, 0.0);
    let churned = mix(b, a, 1.0 - abs(2.0 * first - 1.0));
    let broken = 0.6 * churned.g + 0.4 * churned.a + 0.25 * (textureSampleLevel(noiseMap, noiseMapSampler, xz / 9.0, 0.0).r - 0.5);
    let level = mix(0.78, 0.47, flow.z);
    let soft = 0.06 + 0.5 * sstep(0.05, 0.6, footprint);
    return frame.water.z * flow.z * sstep(level, level + soft, broken);
}

// Light leaving a spot of the water's surface towards the camera.
fn shadeWater(surface: vec3f, direction: vec3f, viewDistance: f32, depth: f32, cover: Cover) -> vec3f
{
    let xz = surface.xz;
    let light = daylightAt(xz);
    let toSun = frame.sunDirection.xyz;

    // Ripples tilt the surface, more where the wind is stronger. (Not as the original has them, nor as
    // they were here at first - two sheets of noise a few metres across, their values taken for the
    // tilt: the same blotches over and over. Now the water has a height, of waves of four sizes laid
    // over each other, each turned its own way and drifting its own way, so that together they never
    // come round again; and the tilt is that height's slope.) Waves smaller than the pixel that looks
    // at them are left out - only their average shows, and each alone would be grain.
    let flatLooking = max(-direction.y, 0.02);
    let footprint = viewDistance * frame.timing.z / flatLooking;
    let step_ = max(0.02, 0.5 * footprint);
    let here = waterHeight(xz, footprint);
    var slope = vec2f(waterHeight(xz + vec2f(step_, 0.0), footprint) - here, waterHeight(xz + vec2f(0.0, step_), footprint) - here) / step_;
    let wavy = 0.55 + 0.45 * frame.wind.z;

    // (Not in the original.) Running water is rippled by its running more than by the wind: the wind's
    // waves, which want room to grow, are small on a stream.
    let flow = waterFlow(xz, depth);
    let running = length(flow.xy) > 0.0;
    var foam = 0.0;
    if (running)
    {
        let fine = max(0.008, 0.5 * footprint);
        let there = streamHeight(xz, footprint, flow);
        let run = vec2f(streamHeight(xz + vec2f(fine, 0.0), footprint, flow) - there, streamHeight(xz + vec2f(0.0, fine), footprint, flow) - there) / fine;
        slope = slope * 0.2 + run / wavy;
        foam = streamFoam(xz, footprint, flow) * sstep(0.004, 0.03, depth);
    }

    let normal = normalize(vec3f(-slope.x * wavy, 1.0, -slope.y * wavy));

    let looking = max(dot(-direction, normal), 0.02);
    // (Not in the original: a film of water a centimetre deep, at the very edge, mirrors little - the edge is not a hard line. No wider: where a bank shelves gently, a wider one was a grey band along it.)
    let fresnel = (0.02 + 0.98 * pow(1.0 - looking, 5.0)) * sstep(0.0, 0.035, depth);
    var mirrored = reflect(direction, normal);
    mirrored.y = abs(mirrored.y);
    var sky = skyInDirection(mirrored, light);

    // (Not in the original.) What stands over the water is mirrored in it too: the land the mirrored
    // ray meets, as it looks from afar through the air between. (Not worked out in a far tile's
    // picture, where water is never looked at.)
    if (landShaped() && frame.capture.x < 0.5)
    {
        var reach: f32;
        let leaving = vec3f(xz.x, surface.y + 0.02, xz.y);
        if (mirroredLand(leaving, mirrored, &reach))
        {
            let met = leaving + mirrored * reach;
            let up = groundNormal(met.xz);
            let seen = shadeGround(met, max(viewDistance + reach, frame.detail.y), max(dot(-mirrored, up), 0.02), up, coverAt(met.xz));
            sky = mix(airTowards(mirrored), seen, throughAir(leaving, met, viewDistance + reach));
        }
    }

    // What comes up out of it: its bed, through water that takes the red out first, and the light
    // the water scatters back itself, more of it the deeper it is.
    // (Not in the original.) How deep it is, for what shows through it, is taken over a stride round the
    // spot and not at the spot alone: the bed is made of flat pieces, and where it drops from a shelf
    // at the bank to the channel the water changed colour along a straight line, shelf by shelf.
    const ROUND: f32 = 0.55;
    let deep = 0.2 * (depth
        + landAt(xz + vec2f(ROUND, 0.35 * ROUND)).y + landAt(xz + vec2f(-0.35 * ROUND, ROUND)).y
        + landAt(xz + vec2f(-ROUND, -0.35 * ROUND)).y + landAt(xz + vec2f(0.35 * ROUND, -ROUND)).y);
    let bedAt = vec3f(xz.x, surface.y - depth, xz.y);
    // (Its bed is always shaded as the ground is from afar - not in the original, where near the camera
    // it is shaded as the ground near is, every clod and blade's shadow on it: seen through rippled water
    // that was a glitter of light and dark, and it stopped in a ring where the ground near stops.)
    // (And it darkens as it goes under, over the first hand's breadth of depth - not all at once at the
    // water's edge, which drew a dark line along every bank.)
    let bed = shadeGround(bedAt, max(viewDistance, frame.detail.y + 1.0), looking, vec3f(0.0, 1.0, 0.0), cover) * mix(WET_GROUND, WET_BED, sstep(0.0, 0.08, deep));
    let through = exp(-frame.waterAbsorbs.xyz * deep * (1.0 + 1.0 / looking));
    let body = frame.waterBody.xyz * lightOnLevelGround(light) * (1.0 - through);
    let under = bed * through + body;

    // And the sun on its ripples.
    let halfway = normalize(toSun - direction);
    // (Where the small waves are left out, the sun's light is spread as wide as they would have thrown it.)
    let smooth_ = mix(WATER_SMOOTH, 40.0, sstep(0.05, 1.5, footprint));
    let glint = pow(max(dot(normal, halfway), 0.0), smooth_) * (smooth_ + 2.0) / 8.0 / looking;
    let sun = light.sun * glint * fresnel * step(0.0, toSun.y);

    // (The white of broken water gives back most of the light that falls on it, whichever way it is seen from.)
    return mix(mix(under, sky, fresnel) + sun, 0.8 * lightOnLevelGround(light), foam);
}

@fragment
fn main(@builtin(position) fragCoord: vec4f, @location(0) inUv: vec2f) -> FragmentOutput
{
    var out: FragmentOutput;
    let onScreen = screenCell(fragCoord.xy);
    let sky = textureLoad(skyImage, min(onScreen, vec2i(textureDimensions(skyImage)) - 1), 0).rgb;

    let ndc = inUv * 2.0 - 1.0;
    var direction = normalize(
        frame.cameraForward.xyz
        + frame.cameraRight.xyz * (ndc.x * frame.cameraRight.w + frame.capture.y)
        - frame.cameraUp.xyz * (ndc.y * frame.cameraUp.w - frame.capture.z));
    let picture = frame.capture.x > 0.5;
    var eye = frame.cameraPosition.xyz;
    if (frame.bake.x > 0.5)
    {
        // A swatch: straight down, every ray parallel.
        eye += frame.bake.y * (frame.cameraRight.xyz * ndc.x - frame.cameraUp.xyz * ndc.y);
        direction = frame.cameraForward.xyz;
    }

    let lawnDrawn = frame.groundLight.w > 0.5;
    var viewDistance: f32;
    var nearestAlong = 0.0;
    var nearestGap = 1e9;
    var found: bool;
    if (landShaped())
    {
        // (Only the frame's own view has its reach worked out: not a far tile's picture, nor a swatch.)
        var from_ = 0.0;
        var met = 0.0;
        if (!picture && frame.bake.x < 0.5)
        {
            from_ = textureLoad(reach, onScreen / REACH_BLOCK, 0).r;

            // (Just short of it: the triangles stand a little over the land, and are not quite its shape.)
            let there = textureLoad(landMet, min(onScreen, vec2i(textureDimensions(landMet)) - 1), 0).r;
            met = select(0.0, there * 0.9998 - 0.01, there > 0.0);
        }

        found = lawnDrawn && followRay(eye, direction, from_, met, &viewDistance, &nearestAlong, &nearestGap);

        // (A far tile's picture holds its tile and what stands in front of it: no further than its far distance.)
        if (found && picture && viewDistance * dot(direction, frame.cameraForward.xyz) > frame.farTiles.x)
        {
            found = false;
        }
    }
    else
    {
        found = lawnDrawn && direction.y < -1e-4 && eye.y > 0.0;
        viewDistance = 0.0;
        if (found)
        {
            viewDistance = -eye.y / direction.y;
        }
    }

    // (How the ground moves from pixel to pixel, for the swatches' mip levels: worked out here, where
    // every pixel of the screen is still taking part.)
    let probe = eye + direction * select(1e4, viewDistance, found);
    swatchDx = dpdx(probe.xz);
    swatchDy = dpdy(probe.xz);

    let farTiles = !picture && frame.farTiles.w > 0.0;
    if (!found)
    {
        // Passing just over a far ridge, the ray may meet the plants standing on it, against the sky.
        var plants: vec3f;
        var t = nearestAlong;
        var shown = 0.0;
        if (farTiles && landShaped() && nearestGap < FAR_PLANTS)
        {
            shown = farGroundAt(eye, direction, false, &t, &plants);
        }

        if (shown > 0.0)
        {
            let clear = throughAir(eye, eye + direction * t, t);
            out.outColour = vec4f(mix(sky, mix(airTowards(direction), plants, clear), shown), 1.0);
            let at = frame.viewProjection * vec4f(eye + direction * t, 1.0);
            out.fragDepth = clamp(at.z / at.w, 0.0, FARTHEST_GROUND_DEPTH);
            return out;
        }

        out.outColour = vec4f(sky, 1.0);
        out.fragDepth = 1.0;
        return out;
    }

    var position = eye + direction * viewDistance;
    var colour = vec3f(0.0);
    let farTile = farTiles && viewDistance >= frame.farTiles.x;
    if (landShaped())
    {
        let bank = landWithBank(position.xz);
        let land = vec2f(bank.x, max(bank.y, 0.0));
        let cover = coverAt(position.xz);
        if (land.y > 0.01)
        {
            colour = shadeWater(position, direction, viewDistance, land.y, cover);
        }
        else
        {
            let up = groundNormal(position.xz);
            let steepness = max(dot(-direction, up), 0.02);
            var t = viewDistance;
            var shown = 0.0;
            if (farTile)
            {
                shown = farGroundAt(eye, direction, true, &t, &colour);
            }

            if (shown < 1.0)
            {
                // (Wet beside the water, and darker for it: not in the original.)
                let own = shadeGround(position, viewDistance, steepness, up, cover) * mix(1.0, WET_GROUND, wetBeside(bank.y));
                colour = select(own, mix(own, colour, shown), shown > 0.0);
            }

            // (Where the ray meets the plants, in front of the ground.)
            if (shown > 0.0)
            {
                viewDistance = t;
                position = eye + direction * t;
            }
        }
    }
    else
    {
        position.y = 0.0;
        let cover = settingsCover();
        var t = viewDistance;
        var shown = 0.0;
        if (farTile)
        {
            shown = farGroundAt(eye, direction, true, &t, &colour);
        }

        if (shown < 1.0)
        {
            let own = shadeGround(position, viewDistance, -direction.y, vec3f(0.0, 1.0, 0.0), cover);
            colour = select(own, mix(own, colour, shown), shown > 0.0);
        }

        if (shown > 0.0)
        {
            viewDistance = t;
            position = eye + direction * t;
        }
    }

    // (A far tile's picture is drawn without the air: it is put on where the picture is shown.)
    let clear = select(select(exp(-viewDistance / HAZE_DISTANCE), throughAir(eye, position, viewDistance), landShaped()), 1.0, picture);
    var air = sky;
    if (landShaped())
    {
        air = airTowards(direction);
    }
    out.outColour = vec4f(mix(air, colour, clear), 1.0);

    // The blades are depth tested against the ground they stand on. On the paved strip the
    // lawn's ground is drawn as far away as can be, so that whatever lies there - below the
    // lawn's level, as a road is - is drawn over it; and where that leaves a sample uncovered,
    // at an edge or beyond its far end, lawn shows and not a hole. The same where the ground has
    // been worked: the earth there, in a hole or on a heap, is drawn by whoever keeps it.
    let clip = frame.viewProjection * vec4f(position, 1.0);
    let left = beyondPaving(position.xz) < 0.0 || groundIsWorked(position.xz);
    out.fragDepth = select(clamp(clip.z / clip.w, 0.0, FARTHEST_GROUND_DEPTH), 1.0, left);
    return out;
}
