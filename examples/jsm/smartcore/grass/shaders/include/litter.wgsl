// What lies on the ground (Cover.litter): dead grass, fallen leaves, bark. Included by plants.wgsl.

// ---- Thatch ----

// Depth of a full mat of thatch (m). Strands rest anywhere between the soil and its top.
const THATCH_DEPTH: f32 = 0.018;

// Strands lie within this angle (radians) either side of the way the mat was last combed -
// by the mower, by feet, by the wind. The combing changes direction every metre or so.
const STRAND_SPREAD: f32 = 4.4;
const COMB_PATCH: f32 = 6.0;

// Most strands are fallen leaves: flat ribbons pointed at both ends.
const STRAND_LENGTH_MIN: f32 = 0.008;  // m
const STRAND_LENGTH_MAX: f32 = 0.036;
const STRAND_WIDTH_MIN: f32 = 0.0009;
const STRAND_WIDTH_MAX: f32 = 0.0022;

// The rest are stems and runners: thin, long and nearly straight.
const STEM_SHARE: f32 = 0.12;
const STEM_LENGTH_MIN: f32 = 0.025;
const STEM_LENGTH_MAX: f32 = 0.08;
const STEM_WIDTH_MIN: f32 = 0.0006;
const STEM_WIDTH_MAX: f32 = 0.0013;

// Size (m) of the patches in which the thatch is all of one age, and so of one colour.
const THATCH_PATCH: f32 = 1.6;

// Thatch lies in drifts: thick in one spot, worn thin a few centimetres on. This is the size
// (m) at which the noise that decides it repeats, and the thinnest and thickest it makes the mat.
const DRIFT_TILE: f32 = 0.9;
const DRIFT_THIN: f32 = 0.35;
const DRIFT_THICK: f32 = 1.5;

fn thatchStrand(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    var state = pcgHash(cellSeed(cell, SALT_THATCH) ^ (slot * 2654435761u));

    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let lawn = sampleLawn(centre, cover);

    // The more thatch, the more of the slots hold a strand.
    let drift = textureSampleLevel(noiseMap, noiseMapSampler, centre / DRIFT_TILE + 0.17, 0.0).g;
    let amount = lawn.thatch * mix(DRIFT_THIN, DRIFT_THICK, sstep(0.3, 0.7, drift));
    blade.present = saturate(fullSlots * amount * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    let combed = PI * textureSampleLevel(noiseMap, noiseMapSampler, centre / COMB_PATCH + 0.71, 0.0).r;
    blade.facing = unitVector(combed + (nextRandom(&state) - 0.5) * STRAND_SPREAD);
    let forward = level(blade.facing);
    let sideways = level(perpendicular(blade.facing));

    let stem = step(1.0 - STEM_SHARE, nextRandom(&state));
    var pick = pow(nextRandom(&state), 1.5);
    let bladeLength = mix(mix(STRAND_LENGTH_MIN, STRAND_LENGTH_MAX, pick), mix(STEM_LENGTH_MIN, STEM_LENGTH_MAX, pick), stem);
    let depth = THATCH_DEPTH * min(amount, 1.0);
    let middle = onGround(plane, centre) + UP * (0.001 + depth * nextRandom(&state));

    // Each end rests at its own height, and the strand bows a little to one side.
    blade.root = middle - forward * bladeLength * 0.5;
    blade.tip = middle + forward * bladeLength * 0.5;
    blade.root.y = heightOn(plane, blade.root.xz) + 0.001 + depth * nextRandom(&state);
    blade.tip.y = heightOn(plane, blade.tip.xz) + 0.001 + depth * nextRandom(&state);
    blade.ground = heightOn(plane, centre);
    blade.bend = middle + sideways * (nextRandom(&state) - 0.5) * mix(0.35, 0.12, stem) * bladeLength;

    pick = nextRandom(&state);
    blade.width = mix(mix(STRAND_WIDTH_MIN, STRAND_WIDTH_MAX, pick), mix(STEM_WIDTH_MIN, STEM_WIDTH_MAX, pick), stem)
                * widened;
    blade.outline = mix(mix(0.55, 1.0, nextRandom(&state)), 0.0, stem);

    // Dead leaves curl and twist as they dry, so few of them lie flat: each catches the sun at
    // its own angle, and at angles that change along it.
    blade.roll = (nextRandom(&state) - 0.5) * 1.1;
    blade.twist = (nextRandom(&state) - 0.5) * 2.2;
    blade.canopy = max(depth, 0.004);

    // Old thatch is greyer and browner than fresh, and darker, in patches a hand or two wide.
    let age = saturate((textureSampleLevel(noiseMap, noiseMapSampler, centre / THATCH_PATCH + 0.43, 0.0).g - 0.5) * 3.0 + 0.4);
    setDeadMaterial(&blade, &state, age);
    blade.baseColour *= mix(1.2, 0.65, age);
    blade.tipColour = blade.baseColour;
    return blade;
}

// ---- Fallen leaves ----
// Gum leaves, as on every lawn of the ground photographs: long, narrow, pointed at both ends, dried
// pale or reddened or weathered grey, curling a little as they dry. They lie in drifts - thick
// under where a tree would be, a few blown across open ground - on the grass where there is grass.

const SALT_LEAF: u32 = 61u;
const FALLEN_LEAF_LENGTH_MIN: f32 = 0.06;   // m
const FALLEN_LEAF_LENGTH_MAX: f32 = 0.14;
const FALLEN_LEAF_WIDTH: f32 = 0.25;        // as a share of its length
const LEAF_DRIFT_TILE: f32 = 2.3;           // m: the size at which the noise that drifts them repeats

// How much of the ground a full litter of leaves hides, and their colour taken together: what the
// ground shows where they are too far off to be drawn (ground.wgsl).
const LEAVES_HIDE: f32 = 0.33;
const LEAVES_AVERAGE: vec3f = vec3f(0.40, 0.29, 0.18);

// How many leaves lie at a spot, as a share of a full litter of them (more than 1 in a drift).
fn leavesAt(xz: vec2f, cover: Cover) -> f32
{
    let drift = textureSampleLevel(noiseMap, noiseMapSampler, xz / LEAF_DRIFT_TILE + 0.41, 0.0).r;
    return cover.litter.leaves * mix(0.25, 1.75, sstep(0.35, 0.65, drift));
}

fn fallenLeaf(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    if (cover.litter.leaves <= 0.0)
    {
        return blade;
    }

    var state = pcgHash(cellSeed(cell, SALT_LEAF) ^ (slot * 2654435761u));
    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let amount = leavesAt(centre, cover);
    blade.present = saturate(fullSlots * amount * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    blade.facing = unitVector(TAU * nextRandom(&state));
    let forward = level(blade.facing);
    let sideways = level(perpendicular(blade.facing));
    let leafLength = mix(FALLEN_LEAF_LENGTH_MIN, FALLEN_LEAF_LENGTH_MAX, nextRandom(&state));

    // On grass it rests on the blades; on bare ground, on the ground. Its ends and its middle each at their own height.
    let lawn = sampleLawn(centre, cover);
    let resting = 0.002 + 0.45 * cover.grass.height * lawn.cover * nextRandom(&state);
    let middle = onGround(plane, centre) + UP * resting;
    blade.root = middle - forward * leafLength * 0.5;
    blade.tip = middle + forward * leafLength * 0.5;
    blade.root.y = heightOn(plane, blade.root.xz) + resting * nextRandom(&state) + 0.001;
    blade.tip.y = heightOn(plane, blade.tip.xz) + resting * nextRandom(&state) + 0.001;
    blade.bend = middle + sideways * (nextRandom(&state) - 0.5) * 0.18 * leafLength + UP * 0.004 * nextRandom(&state);
    blade.ground = heightOn(plane, centre);

    blade.width = leafLength * FALLEN_LEAF_WIDTH * mix(0.75, 1.25, nextRandom(&state)) * widened;
    blade.outline = 1.0;
    blade.roll = (nextRandom(&state) - 0.5) * 0.8;   // dried leaves curl a little: few lie quite flat
    blade.twist = (nextRandom(&state) - 0.5) * 1.0;
    blade.canopy = 0.01;

    let pick = nextRandom(&state);
    var colour: vec3f;
    if (pick < 0.45)
    {
        colour = mix(LEAF_LITTER_PALE, LEAF_LITTER_GREY, nextRandom(&state) * 0.7);
    }
    else if (pick < 0.8)
    {
        colour = mix(LEAF_LITTER_RED, LEAF_LITTER_PALE, nextRandom(&state) * 0.6);
    }
    else
    {
        colour = mix(LEAF_LITTER_GREY, STRAW_BROWN, nextRandom(&state));
    }
    colour *= 0.85;
    blade.baseColour = colour * mix(0.8, 1.15, nextRandom(&state));
    blade.tipColour = blade.baseColour * mix(0.85, 1.1, nextRandom(&state));
    blade.tipStart = 0.5;
    blade.gloss = 0.35;
    blade.glow = 0.25;
    return blade;
}

// ---- Bark mulch ----
// Chips of bark and bits of twig, as in the garden beds of the ground photographs, and the forest
// floor under trees: flat pieces a few centimetres long, grey where weathered and dark where not,
// in a loose layer a centimetre or two deep that hides the ground where it is thick.

const SALT_MULCH: u32 = 67u;
const MULCH_DEPTH: f32 = 0.016;   // m, of a full layer
const CHIP_LENGTH_MIN: f32 = 0.012;
const CHIP_LENGTH_MAX: f32 = 0.055;
const TWIG_SHARE: f32 = 0.15;

const MULCH_HIDE: f32 = 1.0;
const MULCH_AVERAGE: vec3f = vec3f(0.125, 0.112, 0.098);

// How much bark lies at a spot, as a share of a full layer of it.
fn mulchAt(xz: vec2f, cover: Cover) -> f32
{
    let drift = textureSampleLevel(noiseMap, noiseMapSampler, xz / 1.1 + 0.87, 0.0).g;
    return cover.litter.mulch * mix(0.6, 1.4, sstep(0.3, 0.7, drift));
}

fn barkChip(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    if (cover.litter.mulch <= 0.0)
    {
        return blade;
    }

    var state = pcgHash(cellSeed(cell, SALT_MULCH) ^ (slot * 2654435761u));
    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let amount = mulchAt(centre, cover);
    blade.present = saturate(fullSlots * amount * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    blade.facing = unitVector(TAU * nextRandom(&state));
    let forward = level(blade.facing);
    let sideways = level(perpendicular(blade.facing));
    let twig = step(1.0 - TWIG_SHARE, nextRandom(&state));
    let pieceLength = mix(mix(CHIP_LENGTH_MIN, CHIP_LENGTH_MAX, pow(nextRandom(&state), 1.3)), mix(0.03, 0.09, nextRandom(&state)), twig);
    let depth = MULCH_DEPTH * min(amount, 1.0);
    let middle = onGround(plane, centre) + UP * (0.001 + depth * nextRandom(&state));
    blade.root = middle - forward * pieceLength * 0.5;
    blade.tip = middle + forward * pieceLength * 0.5;
    blade.root.y = heightOn(plane, blade.root.xz) + 0.001 + depth * nextRandom(&state);
    blade.tip.y = heightOn(plane, blade.tip.xz) + 0.001 + depth * nextRandom(&state);
    blade.bend = middle + sideways * (nextRandom(&state) - 0.5) * 0.08 * pieceLength;
    blade.ground = heightOn(plane, centre);

    blade.width = mix(pieceLength * mix(0.22, 0.42, nextRandom(&state)), mix(0.002, 0.004, nextRandom(&state)), twig) * widened;
    blade.outline = mix(mix(0.05, 0.35, nextRandom(&state)), 0.0, twig);   // chips: blunt and square-ish
    blade.roll = (nextRandom(&state) - 0.5) * 0.7;
    blade.twist = (nextRandom(&state) - 0.5) * 0.4;
    blade.canopy = max(depth, 0.004);

    let weathered = pow(nextRandom(&state), 0.6);
    blade.baseColour = mix(BARK_DARK, BARK_PALE, weathered) * mix(0.85, 1.15, nextRandom(&state));
    blade.baseColour = mix(blade.baseColour, BARK_DARK * 1.3, twig * 0.6);
    blade.tipColour = blade.baseColour * mix(0.8, 1.1, nextRandom(&state));
    blade.tipStart = 0.6;
    blade.gloss = 0.15;
    blade.glow = 0.0;
    return blade;
}

// ---- Gravel and stones ----
// Small rounded stones scattered on sandy ground, and stones of a few centimetres lying close
// together (the ground photographs 19, 20 and 12). Not ribbons: each is a lump, a little dome
// with an uneven outline (blade_vertex.wgsl, stoneVertex), sitting partly in the ground. A Blade
// carries it: root its middle on the ground, width its radius, tip.y - root.y its height,
// facing the way it is longest, roll how much longer than wide it is, twist a number for its outline.

const SALT_GRAVEL: u32 = 73u;
const SALT_STONE: u32 = 79u;

const GRAVEL_HIDE: f32 = 0.5;
const GRAVEL_AVERAGE: vec3f = vec3f(0.36, 0.26, 0.14);
const STONES_HIDE: f32 = 0.7;
const STONES_AVERAGE: vec3f = vec3f(0.48, 0.43, 0.32);

// How many lie at a spot, as a share of as many as there is room for: they lie in drifts too.
fn gravelAt(xz: vec2f, cover: Cover) -> f32
{
    let drift = textureSampleLevel(noiseMap, noiseMapSampler, xz / 1.7 + 0.19, 0.0).g;
    return cover.litter.gravel * mix(0.3, 1.5, sstep(0.3, 0.7, drift));
}

fn stonesAt(xz: vec2f, cover: Cover) -> f32
{
    let drift = textureSampleLevel(noiseMap, noiseMapSampler, xz / 3.3 + 0.53, 0.0).r;
    return cover.litter.stones * mix(0.2, 1.6, sstep(0.35, 0.65, drift));
}

fn stoneLump(cell: vec2i, slot: u32, share: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane, small: bool) -> Blade
{
    var blade = noBlade();
    if (select(cover.litter.stones, cover.litter.gravel, small) <= 0.0)
    {
        return blade;
    }

    var state = pcgHash(cellSeed(cell, select(SALT_STONE, SALT_GRAVEL, small)) ^ (slot * 2654435761u));
    let centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    var amount: f32;
    if (small)
    {
        amount = gravelAt(centre, cover);
    }
    else
    {
        amount = stonesAt(centre, cover);
    }
    blade.present = saturate(fullSlots * amount * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    let size = pow(nextRandom(&state), 1.8);
    let radius = select(mix(0.010, 0.032, size), mix(0.002, 0.007, size), small);
    blade.width = radius;
    blade.facing = unitVector(TAU * nextRandom(&state));
    blade.roll = mix(0.0, 0.6, nextRandom(&state));
    blade.twist = nextRandom(&state);
    blade.root = onGround(plane, centre);
    blade.ground = blade.root.y;
    blade.tip = blade.root + UP * radius * mix(0.55, 1.1, nextRandom(&state));
    blade.bend = blade.root;
    blade.canopy = max(2.0 * radius, 0.004);

    let pick = nextRandom(&state);
    var colour: vec3f;
    if (small)
    {
        if (pick < 0.7)
        {
            colour = mix(GRAVEL_OCHRE, GRAVEL_OCHRE * vec3f(1.15, 1.1, 0.9), nextRandom(&state));
        }
        else
        {
            colour = mix(GRAVEL_GREY, STONE_QUARTZ, nextRandom(&state) * 0.6);
        }
    }
    else
    {
        if (pick < 0.5)
        {
            colour = mix(STONE_QUARTZ, STONE_YELLOW, nextRandom(&state) * 0.5);
        }
        else if (pick < 0.85)
        {
            colour = mix(STONE_YELLOW, STONE_QUARTZ, nextRandom(&state) * 0.4);
        }
        else
        {
            colour = mix(STONE_RUST, STONE_YELLOW, nextRandom(&state) * 0.5);
        }
    }
    blade.baseColour = colour * mix(0.6, 1.05, nextRandom(&state));
    blade.tipColour = blade.baseColour * mix(0.95, 1.1, nextRandom(&state));   // tops a little paler, bleached
    blade.tipStart = 0.75;
    blade.gloss = 0.1;
    blade.glow = 0.0;
    blade.present = 1.0;   // (a stone is not drawn thinner where there are fewer: it is there or not)
    return blade;
}
