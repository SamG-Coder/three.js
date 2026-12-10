// Plants other than grass (Cover.herbs): weeds, creepers. Included by plants.wgsl.

// ---- Weeds ----

// Chance that a weed cell holds a rosette when the lawn has as many weeds as it can.
const WEED_CHANCE: f32 = 0.30;

const WEED_LEAF_LENGTH: f32 = 0.075;  // m
const WEED_LEAF_WIDTH: f32 = 0.30;    // as a fraction of the leaf's length

// The side of a weed's cell (m): Rendering/GrassLayer.cs, Weeds - two cells to a 0.4 m tile.
const WEED_CELL: f32 = 0.2;

// The weed a spot belongs to, if any: how much the spot is under its leaves, 0 to 1 - the same weeds
// the near ground grows (weedLeaf), found from the cells round the spot. For the ground far off.
fn weedAt(xz: vec2f, cover: Cover, vitality: f32) -> f32
{
    let chance = cover.herbs.weeds * WEED_CHANCE * (0.4 + 0.6 * vitality);
    if (chance <= 0.0)
    {
        return 0.0;
    }

    let cellSize = WEED_CELL;
    let home = vec2i(floor(xz / cellSize));
    var under = 0.0;
    for (var dy = -1; dy <= 1; dy++)
    {
    for (var dx = -1; dx <= 1; dx++)
    {
        var state = cellSeed(home + vec2i(dx, dy), SALT_WEED);
        let centre = (vec2f(home + vec2i(dx, dy)) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
        let size = sstep(0.0, 0.04, chance - nextRandom(&state)) * mix(0.6, 1.4, nextRandom(&state));
        let reach = 0.85 * WEED_LEAF_LENGTH * size;
        // (A rosette's leaves reach out unevenly: its outline is broken, and its edge soft.)
        let ragged = 0.75 + 0.5 * textureSampleLevel(noiseMap, noiseMapSampler, (xz - centre) / 0.11 + 0.3, 0.0).g;
        under = max(under, 1.0 - sstep(0.25 * reach, 1.1 * reach * ragged, distance(xz, centre)));
    }
    }

    return under;
}

// How much of the ground the weeds take, on average, where they are too small to tell apart.
fn weedShare(cover: Cover, vitality: f32) -> f32
{
    let chance = cover.herbs.weeds * WEED_CHANCE * (0.4 + 0.6 * vitality);
    let reach = 0.85 * WEED_LEAF_LENGTH;
    return chance * PI * reach * reach / (WEED_CELL * WEED_CELL) * 0.8;
}

fn weedLeaf(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    var state = cellSeed(cell, SALT_WEED);

    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let lawn = sampleLawn(centre, cover);

    // Weeds come up where the grass leaves them room, but not on dead ground.
    let chance = cover.herbs.weeds * WEED_CHANCE * (0.4 + 0.6 * lawn.vitality);
    let size = sstep(0.0, 0.04, chance - nextRandom(&state)) * mix(0.6, 1.4, nextRandom(&state));
    let leaves = fullSlots * mix(0.5, 1.0, nextRandom(&state));
    let turn = nextRandom(&state);
    blade.present = select(0.0, saturate(leaves * share - f32(slot)), size > 0.0);
    if (blade.present <= 0.0)
    {
        return blade;
    }

    state = pcgHash(state ^ (slot * 2654435761u));

    // Leaves spread evenly around the crown, like the spokes of a wheel.
    blade.facing = unitVector(TAU * (turn + (f32(slot) + 0.6 * nextRandom(&state)) / leaves));
    let forward = level(blade.facing);

    let bladeLength = WEED_LEAF_LENGTH * size * mix(0.6, 1.0, nextRandom(&state));
    let lean = mix(1.05, 1.45, nextRandom(&state));
    let reach = bladeLength * sin(lean);
    let rise = bladeLength * cos(lean);

    blade.root = onGround(plane, centre + blade.facing * 0.004);
    blade.ground = blade.root.y;
    blade.tip = blade.root + forward * reach + UP * rise;
    blade.bend = blade.root + forward * reach * 0.45 + UP * (rise * 1.3 + 0.004);

    blade.width = bladeLength * WEED_LEAF_WIDTH * mix(0.8, 1.2, nextRandom(&state));
    blade.outline = 1.0;
    blade.twist = (nextRandom(&state) - 0.5) * 0.5;
    blade.canopy = max(bladeLength * 0.3, 0.01);

    blade.baseColour = WEED_LEAF * mix(0.8, 1.2, nextRandom(&state));
    blade.tipColour = blade.baseColour * 1.1;
    blade.tipStart = 0.5;
    blade.gloss = 0.3;
    blade.glow = 0.35;
    return blade;
}

// ---- Creepers ----
// Creeping groundcover, as in the ground photographs (01, 05, 11): a mat a few centimetres deep of
// small oval leaves on stems that run along the ground, here and there a round white flower head
// standing just above it. It grows in patches that spread and join, and where it grows it hides
// the ground.

const SALT_CREEPER: u32 = 71u;
const CREEPER_LEAF_MIN: f32 = 0.010;   // m
const CREEPER_LEAF_MAX: f32 = 0.022;
const CREEPER_DEPTH: f32 = 0.035;      // m: how deep the mat is
const CREEPER_FLOWERS: f32 = 0.10;     // share of the slots that hold a flower head where it is flowering well
const CREEPER_PATCH_TILE: f32 = 3.1;   // m: the size at which the noise that makes its patches repeats

const CREEPERS_HIDE: f32 = 0.85;
const CREEPERS_AVERAGE: vec3f = vec3f(0.085, 0.165, 0.050);

// How much of a spot the creepers have grown over, 0 to 1: they spread in patches, and the more of
// them the country has, the more of it the patches cover.
fn creepersAt(xz: vec2f, cover: Cover) -> f32
{
    if (cover.herbs.creepers <= 0.0)
    {
        return 0.0;
    }

    let spreading = textureSampleLevel(noiseMap, noiseMapSampler, xz / CREEPER_PATCH_TILE + 0.23, 0.0).r * 0.6
                  + textureSampleLevel(noiseMap, noiseMapSampler, xz / (0.31 * CREEPER_PATCH_TILE) + 0.67, 0.0).g * 0.4;
    let above = 0.5 + 0.35 * (1.0 - 2.0 * cover.herbs.creepers);   // (the noise lies mostly between 0.15 and 0.85)
    return sstep(above - 0.06, above + 0.06, spreading);
}

fn creeperLeaf(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    if (cover.herbs.creepers <= 0.0)
    {
        return blade;
    }

    var state = cellSeed(cell, SALT_CREEPER);
    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let amount = creepersAt(centre, cover);
    blade.present = saturate(fullSlots * amount * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    state = pcgHash(state ^ (slot * 2654435761u));
    let lawn = sampleLawn(centre, cover);
    let flower = nextRandom(&state) < CREEPER_FLOWERS * lawn.vitality;
    let spot = centre + (vec2f(nextRandom(&state), nextRandom(&state)) - 0.5) * cellSize * 1.4;
    blade.facing = unitVector(TAU * nextRandom(&state));
    let forward = level(blade.facing);
    let above = CREEPER_DEPTH * mix(0.25, 1.0, nextRandom(&state)) * amount;

    if (flower)
    {
        // A round head on a short stalk just above the leaves, seen from above as a dot.
        let head = mix(0.006, 0.010, nextRandom(&state));
        let middle = onGround(plane, spot) + UP * (above + 0.012);
        blade.root = middle - forward * head * 0.5;
        blade.tip = middle + forward * head * 0.5;
        blade.bend = middle + UP * 0.002;
        blade.width = head * 0.95 * widened;
        blade.outline = 1.0;
        blade.baseColour = FLOWER_WHITE * mix(0.85, 1.05, nextRandom(&state));
        blade.tipColour = blade.baseColour * vec3f(1.0, 0.92, 1.05);
        blade.gloss = 0.1;
        blade.glow = 0.4;
    }
    else
    {
        // A small oval leaf, held out level or a little up from its stem.
        let leafLength = mix(CREEPER_LEAF_MIN, CREEPER_LEAF_MAX, nextRandom(&state));
        let base = onGround(plane, spot) + UP * above;
        let tilt = mix(0.0, 0.45, nextRandom(&state)) * leafLength;
        blade.root = base;
        blade.tip = base + forward * leafLength + UP * tilt;
        blade.bend = base + forward * leafLength * 0.5 + UP * (tilt * 0.7 + 0.002);
        blade.width = leafLength * mix(0.45, 0.62, nextRandom(&state)) * widened;
        blade.outline = 0.8;
        let green = mix(CREEPER_DEEP, CREEPER_BRIGHT, nextRandom(&state)) * mix(0.85, 1.15, nextRandom(&state));
        blade.baseColour = mix(mix(STRAW_GOLD, STRAW_BROWN, 0.5), green, sstep(0.0, 0.35, lawn.vitality));
        blade.tipColour = blade.baseColour * 1.08;
        blade.gloss = 0.55;
        blade.glow = 0.45;
    }

    blade.ground = heightOn(plane, spot);
    blade.roll = (nextRandom(&state) - 0.5) * 0.6;
    blade.twist = (nextRandom(&state) - 0.5) * 0.4;
    blade.tipStart = 0.6;
    blade.canopy = max(CREEPER_DEPTH * amount, 0.005);
    return blade;
}
