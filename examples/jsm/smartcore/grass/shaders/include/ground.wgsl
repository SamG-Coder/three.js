#include "plants.wgsl"
#include "shadow.wgsl"
#include "ambient.wgsl"

// The soil under the lawn, and - far from the camera, where no blades are drawn any more - the
// lawn itself as one flat colour.

// Sizes (m) at which the noise texture repeats when it is used for the soil's relief: gentle
// lumps a hand wide, scattered clods and stones the size of a fingertip, crumbs, and grit.
const LUMP_TILE: f32 = 1.9;
const CLOD_TILE: f32 = 0.62;
const CRUMB_TILE: f32 = 0.45;
const GRIT_TILE: f32 = 0.11;

// How tall the relief is compared with how wide: larger makes the sun pick out every crumb.
const RELIEF: f32 = 0.30;

// Size (m) at which the noise repeats when it scatters chaff over the soil, and the range of the
// noise that counts as a crumb of it.
const CHAFF_TILE: f32 = 0.16;
const CHAFF_FROM: f32 = 0.56;
const CHAFF_FULL: f32 = 0.72;

// How much of a crumb of chaff is chaff rather than the soil it is trodden into.
const CHAFF_COVER: f32 = 0.55;

// Distances (m) between which the soil's fine relief fades out. Further away it is smaller than
// a pixel and would only sparkle.
const RELIEF_FADE_START: f32 = 3.0;
const RELIEF_FADE_END: f32 = 12.0;

// How far up the plants the soil counts as being for its light (see ambient.wgsl): on open
// ground it sees the whole sky, under a full mat of thatch or right under a tuft next to none.
const OPEN_UNDER_THATCH: f32 = 0.15;
const OPEN_UNDER_TUFT: f32 = 0.25;

// ---- The lawn from too far away to draw its strands and blades ----
// These numbers were measured from the strands and blades themselves, by rendering the lawn up
// close from above and from the side, so that the flat colours take over without a seam.
// Each is the brightness of something compared with a flat sheet of its colour, seen from along
// the ground and from straight above.

// A mat of thatch: strands shade the strands under them, and from the side one looks into the
// shaded gaps between them.
const MAT_SHADE_ALONG: f32 = 0.16;
const MAT_SHADE_ABOVE: f32 = 0.45;

// Plants: blades shade one another and stand at an angle to the sun, and from the side their
// shaded flanks are all one sees.
const PLANT_SHADE_ALONG: f32 = 0.25;

// ... and where they stand apart on bare ground: each tuft lit on its own, half in its own shade.
// And how much less of the ground such tufts hide, seen from the side. (Measured against full detail.)
const LONE_PLANT_SHADE: f32 = 0.3;

// How much darker a tussock or a weed's rosette is than grass in the open: a dense clump, full of its
// own shade (measured against full detail, where they show as dark spots).
const CLUMP_SHADE: f32 = 0.55;
const SPARSE_SCREEN: f32 = 1.0;
const PLANT_SHADE_ABOVE: f32 = 0.41;

// Share of the sunlight that reaches the ground between plants that are too far away to have
// shadows (see shadow.wgsl); the same number as FAR_SUN_LOW there, counting skylight in.
const FAR_GROUND_LIGHT: f32 = 0.65;

// Share of a low sun's light that a lawn full of upright blades still catches, when level
// ground would catch almost none.
const LOW_SUN_CATCH: f32 = 0.18;

// How well the plants hide the ground behind them: the share hidden is
// 1 - exp(-PLANT_SCREEN * cover / steepness), where steepness is 1 looking straight down and
// falls to 0 looking along the ground. From the side one sees nothing but plants.
const PLANT_SCREEN: f32 = 0.75;

// Distances (m) between which the lawn map's patches blur into the lawn's average. Further
// away than this they are smaller than a pixel, and the map's repeats would show as stripes.
const PATCH_BLUR_START: f32 = 30.0;
const PATCH_BLUR_END: f32 = 140.0;

// Size (m) of the broad regions that keep the distant lawn from being one flat colour.
const FAR_REGION: f32 = 380.0;

// ---- Swatches: the look of each kind of ground, from full detail ----
// Far off, the ground's colours are worked out as they were measured against full detail; its light
// and dark - blades and the gaps between them, strands, leaves, stones - come from the swatches,
// each divided by its own average, so that they change the texture and not the colour. Seen through
// their mip levels, filtered along the slant, they are averaged as a camera averages the ground.

const SWATCH_TILE: f32 = 2.0;          // m: what a swatch covers (Rendering/GroundSwatches.cs)
const SWATCH_LAST_MIP: f32 = 9.0;      // its one-texel level: its average
const SWATCH_LOAM: i32 = 0;
const SWATCH_CRUST: i32 = 1;
const SWATCH_SANDY: i32 = 2;
const SWATCH_SAND: i32 = 3;
const SWATCH_STONE: i32 = 4;
const SWATCH_SNOW: i32 = 5;
const SWATCH_LIVING: i32 = 6;
const SWATCH_DEAD: i32 = 7;
const SWATCH_THATCH: i32 = 8;
const SWATCH_LEAVES: i32 = 9;
const SWATCH_MULCH: i32 = 10;
const SWATCH_GRAVEL: i32 = 11;
const SWATCH_STONES: i32 = 12;
const SWATCH_CREEPERS: i32 = 13;

// How the ground's position changes from one pixel to the next: set by the backdrop, for the mip levels.
var<private> swatchDx: vec2f = vec2f(0.0);
var<private> swatchDy: vec2f = vec2f(0.0);

// How much lighter or darker than its average one kind of ground is at a spot (1 = average).
fn swatchDetail(kind: i32, xz: vec2f) -> vec3f
{
    if (frame.timing.w < 0.5)
    {
        return vec3f(1.0);
    }

    // Two lookups, the second turned and larger, so that the swatch's repeats never line up; their
    // average is less uneven than either, by the square root of two, which is given back.
    const TURN = mat2x2f(0.7314, 0.6820, -0.6820, 0.7314);
    const FIRST: f32 = 1.0 / SWATCH_TILE;
    const SECOND: f32 = 1.0 / (SWATCH_TILE * 1.37);
    let layer = kind;   // (the layer of an array texture is a whole number in WGSL)
    let average = textureSampleLevel(groundSwatches, groundSwatchesSampler, vec2f(0.5, 0.5), layer, SWATCH_LAST_MIP).rgb;
    let sum = textureSampleGrad(groundSwatches, groundSwatchesSampler, xz * FIRST, layer, swatchDx * FIRST, swatchDy * FIRST).rgb
            + textureSampleGrad(groundSwatches, groundSwatchesSampler, TURN * xz * SECOND + 0.41, layer, TURN * swatchDx * SECOND, TURN * swatchDy * SECOND).rgb;
    let detail = sum / max(2.0 * average, vec3f(1e-5));
    return max(1.0 + (detail - 1.0) * 1.414, vec3f(0.05));
}

// Two swatches mixed, looking up only those that count.
fn swatchBetween(first: i32, second: i32, share: f32, xz: vec2f) -> vec3f
{
    if (share <= 0.002)
    {
        return swatchDetail(first, xz);
    }

    if (share >= 0.998)
    {
        return swatchDetail(second, xz);
    }

    return mix(swatchDetail(first, xz), swatchDetail(second, xz), share);
}

// A swatch laid over what is there, as much as there is of it - looked up only where there is any.
fn swatchOver(detail: ptr<function, vec3f>, kind: i32, share: f32, xz: vec2f)
{
    if (share > 0.002)
    {
        *detail = mix(*detail, swatchDetail(kind, xz), share);
    }
}

// The light and dark of the bare ground at a spot: of the kind of soil it most is, told by how crumbly it is.
fn soilDetail(xz: vec2f, cover: Cover) -> vec3f
{
    let crumbs = cover.soil.crumbs;
    if (crumbs > 0.55)
    {
        return swatchBetween(SWATCH_SANDY, SWATCH_LOAM, (crumbs - 0.55) / 0.45, xz);
    }

    if (crumbs > 0.35)
    {
        return swatchBetween(SWATCH_CRUST, SWATCH_SANDY, (crumbs - 0.35) / 0.2, xz);
    }

    return swatchBetween(SWATCH_SAND, SWATCH_CRUST, crumbs / 0.35, xz);
}

// ---- What lies on the ground, from too far away to draw it ----
// Each kind fades out over a range of distances (Rendering/GrassLayer.cs: these mirror its fades);
// as it does, the ground takes over its colour, as much of the ground as it hides.
const LEAVES_FADE_START: f32 = 10.0;
const LEAVES_FADE_END: f32 = 22.0;
const MULCH_FADE_START: f32 = 5.0;
const MULCH_FADE_END: f32 = 10.0;
const CREEPERS_FADE_START: f32 = 8.0;
const CREEPERS_FADE_END: f32 = 18.0;
const GRAVEL_FADE_START: f32 = 4.0;
const GRAVEL_FADE_END: f32 = 9.0;

// A stone's flank against its top (see litterOver), and how bright stony ground is on average against
// its stones' colour, seen from above (their tops in the sun) and from low down (their flanks, half
// in their own shade, and the shadows they throw on one another): measured against full detail.
const STONE_FLANK: f32 = 0.45;
const STONE_LIT_ABOVE: f32 = 0.8;
const STONE_LIT_LOW: f32 = 0.2;

// The same for fallen leaves, which curl: seen low, much of what one sees is their shaded undersides.
const LEAVES_LIT_ABOVE: f32 = 0.9;
const LEAVES_LIT_LOW: f32 = 0.55;
const STONES_FADE_START: f32 = 10.0;
const STONES_FADE_END: f32 = 20.0;

// 'steepness' as for the ground: stones stand up out of it, and seen low they hide more of it.
// 'detail': the light and dark of the ground under it (swatchDetail), changed as it is covered.
fn litterOver(ground_: vec3f, xz: vec2f, cover: Cover, viewDistance: f32, steepness: f32, detail: ptr<function, vec3f>) -> vec3f
{
    var ground = ground_;

    // How much more of the ground a stone hides seen from the side than from above: its flank, which
    // is about as tall as it is wide, as a share of the ground a pixel takes in at this angle.
    let flank = 1.0 + STONE_FLANK * sqrt(max(1.0 - steepness * steepness, 0.0)) / max(steepness, 0.02);
    let mulch = MULCH_HIDE * min(mulchAt(xz, cover), 1.0) * sstep(MULCH_FADE_START, MULCH_FADE_END, viewDistance);
    ground = mix(ground, MULCH_AVERAGE, mulch);
    swatchOver(detail, SWATCH_MULCH, mulch, xz);
    let leaves = min(LEAVES_HIDE * leavesAt(xz, cover), 0.9) * sstep(LEAVES_FADE_START, LEAVES_FADE_END, viewDistance);
    ground = mix(ground, LEAVES_AVERAGE * mix(LEAVES_LIT_LOW, LEAVES_LIT_ABOVE, steepness), leaves);
    swatchOver(detail, SWATCH_LEAVES, leaves, xz);
    let gravel = (1.0 - exp(-GRAVEL_HIDE * gravelAt(xz, cover) * flank)) * sstep(GRAVEL_FADE_START, GRAVEL_FADE_END, viewDistance);
    let stoneLit = mix(STONE_LIT_LOW, STONE_LIT_ABOVE, steepness);
    ground = mix(ground, GRAVEL_AVERAGE * stoneLit, gravel);
    swatchOver(detail, SWATCH_GRAVEL, gravel, xz);
    let stones = (1.0 - exp(-STONES_HIDE * stonesAt(xz, cover) * flank)) * sstep(STONES_FADE_START, STONES_FADE_END, viewDistance);
    ground = mix(ground, STONES_AVERAGE * stoneLit, stones);
    swatchOver(detail, SWATCH_STONES, stones, xz);
    let creepers = CREEPERS_HIDE * creepersAt(xz, cover) * sstep(CREEPERS_FADE_START, CREEPERS_FADE_END, viewDistance);
    swatchOver(detail, SWATCH_CREEPERS, creepers, xz);
    return mix(ground, CREEPERS_AVERAGE, creepers);
}

// ---- Cracks ----
// A crust of dry clay cracks into plates a hand or two across (the ground photographs): thin dark
// lines along the edges between plates, worked out as the edges of cells round scattered points.
const CRACK_CELL: f32 = 0.16;     // m: about how wide a plate is
const CRACK_WIDTH: f32 = 0.003;   // m: how wide an open crack is
const CRACK_DARK: f32 = 0.45;     // how much of the light a crack sends back
const CRACK_FADE: f32 = 10.0;     // m: from here on they are too fine to be seen

// How much of a pixel 'pixel' metres across at a spot is crack, 0 to 1.
fn crackAt(xz: vec2f, pixel: f32) -> f32
{
    // (The plates' edges wander a little, as cracks do.)
    let bent = xz + 0.025 * (textureSampleLevel(noiseMap, noiseMapSampler, xz / 0.37 + 0.11, 0.0).ra - 0.5);
    let p = bent / CRACK_CELL;
    let home = vec2i(floor(p));
    var nearestPoint = vec2f(0.0);
    var nearest = 1e9;
    for (var dy = -1; dy <= 1; dy++)
    {
    for (var dx = -1; dx <= 1; dx++)
    {
        var state = cellSeed(home + vec2i(dx, dy), 71u);
        let point = vec2f(home + vec2i(dx, dy)) + vec2f(nextRandom(&state), nextRandom(&state));
        let away = dot(point - p, point - p);
        if (away < nearest)
        {
            nearest = away;
            nearestPoint = point;
        }
    }
    }

    // The distance to the nearest edge: to the line half-way between the nearest point and each other.
    var edge = 1e9;
    for (var dy = -2; dy <= 2; dy++)
    {
    for (var dx = -2; dx <= 2; dx++)
    {
        var state = cellSeed(home + vec2i(dx, dy), 71u);
        let point = vec2f(home + vec2i(dx, dy)) + vec2f(nextRandom(&state), nextRandom(&state));
        let between = point - nearestPoint;
        if (dot(between, between) > 1e-6)
        {
            edge = min(edge, dot(0.5 * (point + nearestPoint) - p, normalize(between)));
        }
    }
    }

    let width = CRACK_WIDTH * (0.4 + 1.2 * textureSampleLevel(noiseMap, noiseMapSampler, xz / 0.9 + 0.63, 0.0).g);
    let drawn = max(width, pixel);
    return (1.0 - sstep(0.5 * drawn, drawn, edge * CRACK_CELL)) * width / drawn;
}

// Height of the soil's relief at a point, 0 to 1.
fn soilRelief(xz: vec2f) -> f32
{
    let lumps = textureSampleLevel(noiseMap, noiseMapSampler, xz / LUMP_TILE, 0.0).g;
    let crumbs = textureSampleLevel(noiseMap, noiseMapSampler, xz.yx / CRUMB_TILE + 0.53, 0.0).a;
    let grit = textureSampleLevel(noiseMap, noiseMapSampler, xz / GRIT_TILE + 0.67, 0.0).a;

    // Only the tops of the cell pattern: separate clods, not the web of creases between cells.
    let clods = sstep(0.72, 0.95, textureSampleLevel(noiseMap, noiseMapSampler, xz / CLOD_TILE + 0.31, 0.0).b);
    return lumps * 0.25 + crumbs * 0.35 + grit * 0.20 + clods * 0.20;
}

// How much of the sky the soil sees past the tufts standing around a point, 0 to 1.
fn skyPastTufts(xz: vec2f, cover: Cover) -> f32
{
    let cellSize = frame.growth.w;
    let cell = vec2i(floor(xz / cellSize));

    var open = 1.0;
    for (var dy = -1; dy <= 1; dy++)
    {
    for (var dx = -1; dx <= 1; dx++)
    {
        let tuft = tuftInCell(cell + vec2i(dx, dy), cellSize, cover);
        let reach = tuft.radius + 0.5 * cellSize * min(tuft.size, 1.0);
        let near = 1.0 - sstep(0.0, max(reach, 1e-4), distance(xz, tuft.centre));
        open *= 1.0 - (1.0 - OPEN_UNDER_TUFT) * near * min(tuft.size, 1.0);
    }
    }

    return open;
}

// Colour of the ground once the strands of thatch on it are no longer drawn: the soil where
// there is none, the mat where there is. 'steepness': 1 looking straight down, 0 along the ground.
// 'matted': how closed the place is, as a whole, by thatch or by grass (matted(), not the spot's).
// How closed a place is over its ground, 0 (open) to 1 (as closed as the lawn the far colours were
// measured on): what shades the ground, and what the plants shade on one another, grow in step
// with how much of the ground is covered - and from the lawn's 0.8 on, they are as measured.
fn closedBy(covered: f32) -> f32
{
    return saturate(covered / 0.8);
}

// How closed a place is over its ground, as a whole: by a mat of dead grass, or by the grass
// standing over the mat - either shades what lies under it.
fn matted(cover: Cover) -> f32
{
    return max(cover.litter.thatch, cover.grass.cover);
}

fn matOverSoil(soil: vec3f, thatch: f32, steepness: f32, matted: f32) -> vec3f
{
    // The strands shade one another only where the place has a mat of them, as a lawn does: a few
    // lying on bare ground are lit as well as the ground is.
    let shaded = closedBy(matted);
    let mat = mix(STRAW_PALE, STRAW_GREY, 0.5) * mix(1.0, mix(MAT_SHADE_ALONG, MAT_SHADE_ABOVE, steepness), shaded);
    return mix(soil, mat, thatch * 0.85);
}

// The colour of the lawn at a spot as a whole, plants and all, seen from a direction.
fn lawnFromAfar(xz: vec2f, steepness: f32, viewDistance: f32, cover: Cover) -> vec3f
{
    var lawn = sampleLawn(xz, cover);

    // How long a stretch of ground one pixel takes in, along the view: patches smaller than that are
    // seen as their average, not as whichever one the pixel's middle happens to fall on (which streaks).
    // Seen low through grass, what one sees is the first of the canopy along the view, as deep as the
    // grass is tall over the slant: patches smaller than that are averaged too (measured against full detail).
    let throughCanopy = cover.grass.height * lawn.cover / max(steepness, 0.02);
    let pixelAlong = viewDistance * frame.timing.z / max(steepness, 0.02);
    let footprint = max(pixelAlong, throughCanopy);
    let blurred = max(sstep(PATCH_BLUR_START, PATCH_BLUR_END, viewDistance), sstep(0.2, 1.5, footprint));
    let region = textureSampleLevel(noiseMap, noiseMapSampler, xz / FAR_REGION, 0.0).r - 0.5;
    lawn.vitality = mix(lawn.vitality, saturate(cover.grass.living + region * cover.grass.patchiness), blurred);
    lawn.cover = mix(lawn.cover, saturate(cover.grass.cover + region * cover.grass.patchiness), blurred);
    lawn.thatch = mix(lawn.thatch, cover.litter.thatch, blurred);

    // (Where nothing grows or lies, nothing stands between the sun and the ground.)
    // (Measured against full detail: seen from afar, even sparse ground is seen mostly where things
    // standing or lying on it shade it - only bare rock, sand or snow with nothing on them is not.)
    let between = mix(1.0, FAR_GROUND_LIGHT, saturate(4.0 * lawn.cover + 2.0 * lawn.thatch + 3.0 * (cover.litter.gravel + cover.litter.stones) + cover.grass.tussocks));
    var groundDetail = soilDetail(xz, cover);
    swatchOver(&groundDetail, SWATCH_THATCH, lawn.thatch * 0.85, xz);
    var ground = litterOver(matOverSoil(GROUND_LOAM * soilTint(lawn.soil), lawn.thatch, steepness, matted(cover)), xz, cover, 1e9, steepness, &groundDetail);
    ground *= between * groundDetail;

    // Plants shade one another, and from the side hide the ground, only where the place is
    // grown over as a lawn is: tufts standing apart on bare ground are lit, and seen between.
    let closed = closedBy(cover.grass.cover);
    var plants = lawnPlantAlbedo(lawn) * mix(LONE_PLANT_SHADE, mix(PLANT_SHADE_ALONG, PLANT_SHADE_ABOVE, steepness), closed);
    plants *= swatchBetween(SWATCH_DEAD, SWATCH_LIVING, lawn.vitality, xz);
    // (A few tufts on bare ground hide little of it, even from the side: they stand apart, with ground showing between.)
    let hidden = 1.0 - exp(-PLANT_SCREEN * lawn.cover * mix(SPARSE_SCREEN, 1.0, closed) / max(steepness, 0.02));
    var seen = mix(ground, plants, hidden);

    // Weeds, where the near ones are: rosettes of dark leaves pressed to the ground, seen as spots until
    // they are smaller than a pixel, then as the share of the ground they take.
    if (cover.herbs.weeds > 0.0)
    {
        let resolved = 1.0 - sstep(0.05, 0.25, pixelAlong);
        let under = mix(weedShare(cover, lawn.vitality), weedAt(xz, cover, lawn.vitality), resolved);
        seen = mix(seen, WEED_LEAF * mix(PLANT_SHADE_ALONG, PLANT_SHADE_ABOVE, steepness) * CLUMP_SHADE, under * mix(0.6, 1.0, steepness));
    }

    // Tussocks, where the near ones are: clumps greener and darker than the grass round them - seen as
    // spots while they are larger than a pixel, then as the share of the ground they take, which seen
    // low is more, for they stand up out of the rest.
    if (cover.grass.tussocks > 0.0)
    {
        let share = cover.grass.tussocks * TUSSOCK_CHANCE * TUSSOCK_AREA;
        let flank = 1.0 + TUSSOCK_FLANK * sqrt(max(1.0 - steepness * steepness, 0.0)) / max(steepness, 0.02);
        let resolved = 1.0 - sstep(0.08, 0.35, pixelAlong);
        // (Its outline broken, as a clump of blades is, and its edge soft.)
        let ragged = sstep(0.25, 0.75, textureSampleLevel(noiseMap, noiseMapSampler, xz / 0.37 + 0.61, 0.0).g);
        let spot = mix(1.0 - exp(-share * flank), min(tussockAt(xz, cover).w * flank * mix(0.45, 1.0, ragged), 1.0), resolved);
        var tussock = lawn;
        tussock.vitality = saturate(lawn.vitality + TUSSOCK_GREENER);
        let clump = lawnPlantAlbedo(tussock) * mix(PLANT_SHADE_ALONG, PLANT_SHADE_ABOVE, steepness) * CLUMP_SHADE;
        seen = mix(seen, clump, spot);
    }

    return seen;
}

// Light leaving a point on the ground towards the camera.
// 'steepness': 1 looking straight down at it, 0 looking along the ground; 'up': which way is up
// from the ground there (land.wgsl); 'cover': what covers it.
// The ground from too far away to draw anything on it: the stand-in, lit.
fn groundFromAfar(position: vec3f, viewDistance: f32, steepness: f32, up: vec3f, cover: Cover) -> vec3f
{
    let light = daylightAt(position.xz);
    let toSun = frame.sunDirection.xyz;

    // Blades stand up, so a low sun that hardly lights the ground still lights them - but not on
    // a slope that faces away from it; and a slope sees less of the sky.
    let facing = dot(up, toSun);
    let lightOnPlants = light.sun * mix(LOW_SUN_CATCH, 1.0, max(facing, 0.0)) * sstep(-0.2, 0.1, facing)
                      + light.sky * (0.5 + 0.5 * up.y);
    return lawnFromAfar(position.xz, steepness, viewDistance, cover) * lightOnPlants;
}

fn shadeGround(position: vec3f, viewDistance: f32, steepness: f32, up: vec3f, cover: Cover) -> vec3f
{
    // Far away the blades are no longer drawn, and the ground takes over their colour - only that
    // half is worked out where only it shows, and only the near half where only that does.
    let far = sstep(frame.detail.x, frame.detail.y, viewDistance);
    var fromAfar = vec3f(0.0);
    if (far > 0.0)
    {
        fromAfar = groundFromAfar(position, viewDistance, steepness, up, cover);
    }

    if (far >= 1.0)
    {
        return fromAfar;
    }

    return mix(groundNear(position, viewDistance, steepness, up, cover), fromAfar, far);
}

// The ground near: soil, and what lies on it where it is no longer drawn.
fn groundNear(position: vec3f, viewDistance: f32, steepness: f32, up: vec3f, cover: Cover) -> vec3f
{
    let xz = position.xz;
    let lawn = sampleLawn(xz, cover);
    let light = daylightAt(xz);

    // How far off the spot counts as for what is drawn and what stands in: in full detail, nothing stands in.
    let lodDistance = distanceForDetail(viewDistance);
    let detailDistance = select(lodDistance, 0.0, frame.timing.y > 0.5);
    let toSun = frame.sunDirection.xyz;

    // Relief: the sun picks out lumps, clods and grit, each lit on one side.
    let nearby = 1.0 - sstep(RELIEF_FADE_START, RELIEF_FADE_END, detailDistance);
    const STEP: f32 = 0.0008;
    let height = soilRelief(xz);
    let slope = vec2f(soilRelief(xz + vec2f(STEP, 0.0)) - height, soilRelief(xz + vec2f(0.0, STEP)) - height) / STEP;
    let relief = RELIEF * mix(0.25, 1.0, cover.soil.crumbs) * 0.01 * nearby;
    let normal = normalize(up + vec3f(-slope.x * relief, 0.0, -slope.y * relief));
    let chaff = textureSampleLevel(noiseMap, noiseMapSampler, xz.yx / CHAFF_TILE + 0.29, 0.0).a;

    // Colour: darker in the hollows, paler on top, dusted with crumbled dead grass under thatch.
    var albedo = mix(SOIL, SOIL_PALE, sstep(0.35, 0.75, height)) * soilTint(lawn.soil);
    albedo *= mix(1.0, 0.55 + 0.9 * height, nearby * mix(0.35, 1.0, cover.soil.crumbs));

    // A dry crust: smoother than crumbly earth, and cracked.
    if (cover.soil.cracks > 0.0 && detailDistance < CRACK_FADE)
    {
        let crack = crackAt(xz, viewDistance * frame.timing.z) * cover.soil.cracks * (1.0 - sstep(0.6 * CRACK_FADE, CRACK_FADE, detailDistance));
        albedo *= 1.0 - (1.0 - CRACK_DARK) * crack;
    }
    albedo = mix(albedo, LITTER, lawn.thatch * nearby * CHAFF_COVER * sstep(CHAFF_FROM, CHAFF_FULL, chaff));

    var open = mix(1.0, OPEN_UNDER_THATCH, lawn.thatch) * skyPastTufts(xz, cover);

    // Where the strands of thatch are no longer drawn, the ground shows the mat instead of the
    // soil under it, lit as the top of the mat would be.
    // It does so late: the few strands left half-way are in full sun, with no others to shade
    // them, and make up for the mat by themselves.
    var thatchGone = sstep(frame.detail.z, frame.detail.w, lodDistance);
    thatchGone *= thatchGone * thatchGone;
    albedo = mix(albedo, matOverSoil(albedo, lawn.thatch, steepness, matted(cover)), thatchGone);

    // And where the leaves, the bark and the creepers lying on it are no longer drawn, their colour -
    // and, once its own relief and strands are no longer drawn either, the swatches' light and dark.
    var detail = vec3f(1.0);
    if (nearby < 0.998)
    {
        detail = mix(soilDetail(xz, cover), vec3f(1.0), nearby);
    }
    swatchOver(&detail, SWATCH_THATCH, thatchGone * lawn.thatch * 0.85, xz);
    albedo = litterOver(albedo, xz, cover, detailDistance, steepness, &detail) * detail;
    open = mix(open, 1.0, thatchGone * lawn.thatch);

    // Past the blades' shadow map, what is given is the sunlight that reaches the ground under a
    // lawn; where the place is not grown over, nearly all of it does, but for the tufts' own shadows.
    var sunSeen = sunVisibility(position, 0.0);
    let pastMap = sstep(frame.shadow.y, frame.shadow.z, lodDistance);
    let grownOver = closedBy(cover.grass.cover);
    sunSeen = mix(sunSeen, mix(1.0 - 0.3 * lawn.cover, sunSeen, grownOver), pastMap);
    let sun = light.sun * sunSeen * max(dot(normal, toSun), 0.0);
    return albedo * (sun + ambientLight(normal, open, lawn, light));
}
