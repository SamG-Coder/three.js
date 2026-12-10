#include "frame.wgsl"
#include "common.wgsl"
#include "soils.wgsl"

// The land the lawn grows on, when it is handed one (frame.land.x = 1): the shape of the ground
// and what covers it, as squares of samples one inside the other round the camera - each twice as
// coarse and twice as wide as the one inside it - side by side in two images. Sample i of a square
// is stored at place i mod its side (it wraps round as the camera moves). Read texel by texel, and
// worked out between samples here, so that every shader gets exactly the same ground.
// Without land the ground is the plane y = 0 and is covered as the lawn's settings say.

@group(1) @binding(4) var landHeights: texture_2d<f32>;   // x = the ground's height (m), y = how deep water stands on it (m)
@group(1) @binding(5) var landCovers: texture_2d<u32>;   // what covers the ground, packed (see Cover)

// What covers the ground at a spot, sorted as SmartWorld sorts it (Biomes/GroundCover.cs): the
// grass, what lies on the ground, the other plants, and the bare ground between.
struct Grass
{
    living: f32,       // share of the grass that is alive
    cover: f32,        // share of the ground with grass on it
    patchiness: f32,   // how unevenly both are spread
    height: f32,       // how long a full-grown blade is (m)
    tussocks: f32,     // clumps a hand or two across standing out of the rest
};

struct Litter
{
    thatch: f32,   // dead grass lying on the ground
    leaves: f32,   // fallen leaves
    mulch: f32,    // chips of bark and bits of twig
    gravel: f32,   // small stones
    stones: f32,   // stones of a few centimetres
};

struct Herbs
{
    weeds: f32,     // rosettes of broad leaves pressed to the ground
    creepers: f32,  // a low mat of small leaves on creeping stems, flowering
};

struct Cover
{
    grass: Grass,
    litter: Litter,
    herbs: Herbs,
    soil: Soil,       // the bare ground (soils.wgsl)
};

// The longest grass that can be told (m). Mirrors LawnCover.TallestGrass.
const TALLEST_GRASS: f32 = 0.4;

// Four whole numbers of a byte a number (Lawn/LawnLand.cs, LawnCover): grass living, cover,
// patchiness, height; tussocks, thatch, leaves, mulch; gravel, stones, weeds, creepers; the soil's
// main kind and other kind (as numbers), how much of the other, cracks.
fn unpackCover(packed: vec4u) -> Cover
{
    let a = unpack4x8unorm(packed.x);
    let b = unpack4x8unorm(packed.y);
    let c = unpack4x8unorm(packed.z);
    let d = unpack4x8unorm(packed.w);
    var soil = mixSoil(soilKind(i32(packed.w & 0xFFu)), soilKind(i32((packed.w >> 8u) & 0xFFu)), d.z);
    soil.cracks = d.w;
    return Cover(
        Grass(a.x, a.y, a.z, a.w * TALLEST_GRASS, b.x),
        Litter(b.y, b.z, b.w, c.x, c.y),
        Herbs(c.z, c.w),
        soil);
}

fn mixCover(a: Cover, b: Cover, share: f32) -> Cover
{
    return Cover(
        Grass(mix(a.grass.living, b.grass.living, share), mix(a.grass.cover, b.grass.cover, share),
              mix(a.grass.patchiness, b.grass.patchiness, share), mix(a.grass.height, b.grass.height, share),
              mix(a.grass.tussocks, b.grass.tussocks, share)),
        Litter(mix(a.litter.thatch, b.litter.thatch, share), mix(a.litter.leaves, b.litter.leaves, share),
               mix(a.litter.mulch, b.litter.mulch, share), mix(a.litter.gravel, b.litter.gravel, share),
               mix(a.litter.stones, b.litter.stones, share)),
        Herbs(mix(a.herbs.weeds, b.herbs.weeds, share), mix(a.herbs.creepers, b.herbs.creepers, share)),
        mixSoil(a.soil, b.soil, share));
}

fn landShaped() -> bool
{
    return frame.land.x > 0.5;
}

// What covers level ground, the same everywhere: the lawn's settings, or the kind a swatch is made of.
fn settingsCover() -> Cover
{
    return unpackCover(frame.flatCover);
}

// ---- Finding a spot in the squares ----

// Samples kept clear of a square's edge, and over how many more it gives way to the next coarser
// square: so that where one square ends the ground does not step.
const LAND_EDGE: f32 = 2.0;
const LAND_BLEND: f32 = 14.0;

// Where in the land a spot is: the finest square that holds it with room to spare, the spot in
// that square's samples, and how much of the answer is that square's rather than the next one's.
struct LandSpot
{
    level: i32,
    grid: vec2f,   // in samples of that square's grid (sample i is at i times its spacing)
    keep: f32,     // 1 = all of it from this square; less, the rest from the next coarser one
};

fn findLand(xz: vec2f) -> LandSpot
{
    let levels = i32(frame.land.z);
    let side = frame.land.y;
    let finest = frame.landLevels[0].z;

    // A first guess from how far the spot is from the camera (the squares are round it).
    let away = abs(xz - frame.cameraPosition.xz);
    let far = max(away.x, away.y);
    var level = i32(clamp(floor(log2(max(far, 1e-3) / (finest * (0.5 * side - LAND_EDGE - LAND_BLEND)))), 0.0, f32(levels - 1)));
    for (; level < levels; level++)
    {
        let window = frame.landLevels[level];
        if (window.w < 0.5)
        {
            continue;
        }

        let grid = xz / window.z;
        let inSquare = grid - window.xy;
        let inside = min(min(inSquare.x, inSquare.y), min(side - 1.0 - inSquare.x, side - 1.0 - inSquare.y));
        if (inside >= LAND_EDGE || level == levels - 1)
        {
            let keep = select(sstep(LAND_EDGE, LAND_EDGE + LAND_BLEND, inside), 1.0, level == levels - 1);
            return LandSpot(level, clamp(grid, window.xy, window.xy + side - 1.001), keep);
        }
    }

    return LandSpot(levels - 1, vec2f(0.0), 1.0);
}

fn landTexel(level: i32, grid: vec2i) -> vec2i
{
    let side = i32(frame.land.y);
    return vec2i(level * side + (grid.x & (side - 1)), grid.y & (side - 1));
}

// The ground and the water on it, between the four samples round a spot of one square.
fn landOnLevel(level: i32, grid: vec2f) -> vec2f
{
    let below = floor(grid);
    let f = grid - below;
    let i = vec2i(below);
    let a = textureLoad(landHeights, landTexel(level, i), 0).xy;
    let b = textureLoad(landHeights, landTexel(level, i + vec2i(1, 0)), 0).xy;
    let c = textureLoad(landHeights, landTexel(level, i + vec2i(0, 1)), 0).xy;
    let d = textureLoad(landHeights, landTexel(level, i + vec2i(1, 1)), 0).xy;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

fn coverOnLevel(level: i32, grid: vec2f) -> Cover
{
    let below = floor(grid);
    let f = grid - below;
    let i = vec2i(below);
    let a = unpackCover(textureLoad(landCovers, landTexel(level, i), 0));
    let b = unpackCover(textureLoad(landCovers, landTexel(level, i + vec2i(1, 0)), 0));
    let c = unpackCover(textureLoad(landCovers, landTexel(level, i + vec2i(0, 1)), 0));
    let d = unpackCover(textureLoad(landCovers, landTexel(level, i + vec2i(1, 1)), 0));
    return mixCover(mixCover(a, b, f.x), mixCover(c, d, f.x), f.y);
}

// The same spot of the next coarser square: its grid is every other sample of this one's.
fn coarser(spot: LandSpot) -> vec2f
{
    let window = frame.landLevels[spot.level + 1];
    let side = frame.land.y;
    return clamp(spot.grid * 0.5, window.xy, window.xy + side - 1.001);
}

// ---- What anyone may ask ----

// The ground's height at a spot (x), and the depth of the water on it as the samples hold it (y): on
// a bank less than nothing, how far down the water's surface is (m).
fn landWithBank(xz: vec2f) -> vec2f
{
    if (!landShaped())
    {
        return vec2f(0.0);
    }

    let spot = findLand(xz);
    var here = landOnLevel(spot.level, spot.grid);
    if (spot.keep < 1.0)
    {
        here = mix(landOnLevel(spot.level + 1, coarser(spot)), here, spot.keep);
    }

    return here;
}

// The ground's height at a spot (x), and how deep water stands on it (y), both in metres.
// (On a bank the samples hold less than nothing for the depth - how far down the water is - so
// that between them the water's edge falls where the ground meets its surface: LandAround.
// landWithBank gives that as it is; here it is none.)
fn landAt(xz: vec2f) -> vec2f
{
    let here = landWithBank(xz);
    return vec2f(here.x, max(here.y, 0.0));
}

// (Not in the original.) How wet the ground is from the water beside it, 0 to 1: wet at the water's
// edge, dry a hand's breadth above its surface.
const WET_ABOVE_WATER: f32 = 0.10;

// How much darker wet ground is than dry.
const WET_GROUND: f32 = 0.62;

// 'depth' as landWithBank gives it: less than nothing on a bank.
fn wetBeside(depth: f32) -> f32
{
    return select(0.0, 1.0 - sstep(0.0, WET_ABOVE_WATER, -depth), landShaped());
}

fn groundHeight(xz: vec2f) -> f32
{
    return landAt(xz).x;
}

// The distance between samples of the finest square that holds a spot (m): what is worth telling apart there.
fn landSpacing(xz: vec2f) -> f32
{
    if (landShaped())
    {
        return frame.landLevels[findLand(xz).level].z;
    }

    return 0.05;
}

// Which way is up at a spot of the ground: across one sample each way, so that it turns smoothly
// from sample to sample instead of in facets.
fn groundNormal(xz: vec2f) -> vec3f
{
    if (!landShaped())
    {
        return vec3f(0.0, 1.0, 0.0);
    }

    let e = landSpacing(xz);
    let east = groundHeight(xz + vec2f(e, 0.0)) - groundHeight(xz - vec2f(e, 0.0));
    let south = groundHeight(xz + vec2f(0.0, e)) - groundHeight(xz - vec2f(0.0, e));
    return normalize(vec3f(-east, 2.0 * e, -south));
}

// What covers the ground at a spot.
fn coverAt(xz: vec2f) -> Cover
{
    if (!landShaped())
    {
        return settingsCover();
    }

    let spot = findLand(xz);
    var here = coverOnLevel(spot.level, spot.grid);
    if (spot.keep < 1.0)
    {
        here = mixCover(coverOnLevel(spot.level + 1, coarser(spot)), here, spot.keep);
    }

    return here;
}

// ---- The ground under a tile of the lawn, taken as flat (the tile list hands it on) ----

struct GroundPlane
{
    corner: vec2f,    // the tile's corner (m)
    height: f32,      // the ground's height there (m)
    slope: vec2f,     // its rise for a metre along x and along z
};

fn heightOn(plane: GroundPlane, xz: vec2f) -> f32
{
    return plane.height + dot(plane.slope, xz - plane.corner);
}

// A spot of the ground, on it.
fn onGround(plane: GroundPlane, xz: vec2f) -> vec3f
{
    return vec3f(xz.x, heightOn(plane, xz), xz.y);
}
