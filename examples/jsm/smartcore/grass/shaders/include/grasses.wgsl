// The grass (Cover.grass): tufts, and tussocks made of them. Included by plants.wgsl.

// ---- Tufts ----

// How strongly a tuft's blades are swept towards one side, as a fraction of their fanning out.
const TUFT_COMB: f32 = 0.8;

// How much of a blade's direction is its own rather than straight out from the crown. Without
// it a tuft is a neat star, which grass never is.
const TUFT_DISORDER: f32 = 1.2;

// Lean of a blade from the vertical (radians): in the middle of a tuft and at its rim.
const LEAN_CENTRE: f32 = 0.25;
const LEAN_RIM: f32 = 1.05;

// Extra lean of dead blades, which have lost the stiffness that held them up.
const LEAN_DEAD: f32 = 0.55;

const BLADE_WIDTH_MIN: f32 = 0.0013;  // m; most blades are near this
const BLADE_WIDTH_MAX: f32 = 0.0036;

// Share of the blades of a living tuft that are dead.
const DEAD_BLADES: f32 = 0.12;

struct Tuft
{
    centre: vec2f,   // m
    radius: f32,     // of the crown the blades grow out of (m)
    size: f32,       // scales the number and length of its blades; 0 = no tuft in this cell
    alive: f32,      // 1 = alive, 0 = dead
    fresh: f32,      // how well a living tuft is doing, 0 to 1
    comb: vec2f,     // its blades are swept towards this side
    seed: u32,       // start of the random sequence of its blades
    tussock: f32,          // how much it is part of a tussock (below): 0 not at all, 1 wholly
    tussockCentre: vec2f,  // the middle of that tussock (m)
    tussockReach: f32,     // how far from its middle that tussock's crown reaches (m)
};

// ---- Tussocks ----
// Clumps of grass a hand or two across standing out of the rest, as in a dry lawn and on bare sand
// (the photographs): the tufts within one are all part of it - fuller, with longer blades fanning
// out from its middle, and greener than the dead grass round them, for a tussock is deep-rooted.

// One tussock at most to a cell of this grid (m); the chance a cell has one is what covers the
// ground's 'tussocks' times this.
const TUSSOCK_CELL: f32 = 0.55;
const TUSSOCK_CHANCE: f32 = 0.9;

// How far its crown reaches from its middle (m), and how many times longer than the lawn's its blades grow.
const TUSSOCK_REACH_MIN: f32 = 0.10;
const TUSSOCK_REACH_MAX: f32 = 0.21;
const TUSSOCK_LENGTH: f32 = 3.0;

// How much greener a tussock is than the grass round it: it counts the lawn as this much more alive.
const TUSSOCK_GREENER: f32 = 0.3;

// How much of a tussock cell a tussock's crown takes, on average (its crown about 0.85 of its reach
// across: pi * (0.85 * 0.155)^2 / 0.55^2), and how much its flank adds to that seen from the side.
const TUSSOCK_AREA: f32 = 0.18;
const TUSSOCK_FLANK: f32 = 0.9;

// The tussock a spot belongs to, if any: x and y its middle, z how far its crown reaches, w how much the spot is part of it.
fn tussockAt(xz: vec2f, cover: Cover) -> vec4f
{
    var found = vec4f(0.0);
    if (cover.grass.tussocks <= 0.0)
    {
        return found;
    }

    let nearest = vec2i(floor(xz / TUSSOCK_CELL - 0.5));
    for (var dy = 0; dy <= 1; dy++)
    {
    for (var dx = 0; dx <= 1; dx++)
    {
        var state = cellSeed(nearest + vec2i(dx, dy), SALT_TUSSOCK);
        if (nextRandom(&state) >= cover.grass.tussocks * TUSSOCK_CHANCE)
        {
            continue;
        }

        // Kept a crown's reach from the cell's edges, so that no tussock is cut off by the next cell.
        let middle = (vec2f(nearest + vec2i(dx, dy)) + 0.3 + 0.4 * vec2f(nextRandom(&state), nextRandom(&state))) * TUSSOCK_CELL;
        let reach = mix(TUSSOCK_REACH_MIN, TUSSOCK_REACH_MAX, nextRandom(&state));
        let part = 1.0 - sstep(0.7, 1.0, distance(xz, middle) / reach);
        if (part > found.w)
        {
            found = vec4f(middle, reach, part);
        }
    }
    }

    return found;
}

// ---- The tuft in a cell ----

// The tuft in one cell of the tuft grid (which may be no tuft at all).
// Also used by the ground shader, to darken the soil under each tuft.
fn tuftInCell(cell: vec2i, cellSize: f32, cover: Cover) -> Tuft
{
    var state = cellSeed(cell, SALT_TUFT);

    var tuft: Tuft;
    tuft.centre = (vec2f(cell) + vec2f(nextRandom(&state), nextRandom(&state))) * cellSize;
    let lawn = sampleLawn(tuft.centre, cover);

    // More cover means more of the cells hold a tuft. A tuft grows in over a small range of
    // cover instead of popping up, which matters while the lawn is changing.
    let grown = sstep(0.0, 0.08, lawn.cover - nextRandom(&state) * 0.92);
    tuft.size = grown * lawn.vigour * mix(0.6, 1.35, nextRandom(&state));
    // In a closed lawn the tufts have grown into one another and there is no telling them apart.
    tuft.radius = cellSize * mix(0.30, 0.60, nextRandom(&state)) * max(tuft.size, 0.3) * mix(1.0, 1.8, lawn.cover * lawn.cover);

    let luck = nextRandom(&state);
    tuft.alive = sstep(-0.04, 0.04, lawn.vitality - luck);
    tuft.fresh = saturate(lawn.vitality * 0.6 + 0.4 * (lawn.vitality - luck) + 0.3);

    tuft.comb = unitVector(TAU * nextRandom(&state)) * TUFT_COMB * nextRandom(&state);
    tuft.seed = state;

    // Part of a tussock: there is a tuft in every cell of it, full, and it lives or dies with the tussock.
    let tussock = tussockAt(tuft.centre, cover);
    tuft.tussock = tussock.w;
    tuft.tussockCentre = tussock.xy;
    tuft.tussockReach = max(tussock.z, 1e-3);
    if (tussock.w > 0.0)
    {
        var own = cellSeed(vec2i(floor(tussock.xy * 97.0)), SALT_TUSSOCK + 1u);
        let luck = nextRandom(&own);
        let alive = sstep(-0.06, 0.06, lawn.vitality + TUSSOCK_GREENER - luck);
        let fresh = saturate((lawn.vitality + TUSSOCK_GREENER) * 0.6 + 0.4 * (lawn.vitality + TUSSOCK_GREENER - luck) + 0.3);
        tuft.size = mix(tuft.size, mix(0.9, 1.25, nextRandom(&state)), tussock.w);
        tuft.radius = mix(tuft.radius, 0.5 * cellSize, tussock.w);
        tuft.alive = mix(tuft.alive, alive, tussock.w);
        tuft.fresh = mix(tuft.fresh, fresh, tussock.w);
        tuft.comb *= 1.0 - tussock.w;
    }

    return tuft;
}

fn tuftBlade(cell: vec2i, slot: u32, share: f32, widened: f32, fullSlots: f32, cellSize: f32, cover: Cover, plane: GroundPlane) -> Blade
{
    var blade = noBlade();
    let tuft = tuftInCell(cell, cellSize, cover);
    if (tuft.size <= 0.0)
    {
        return blade;
    }

    var tuftState = tuft.seed;
    let count = fullSlots * mix(0.7, 1.0, nextRandom(&tuftState)) * sstep(0.0, 0.5, tuft.size);
    blade.present = saturate(count * share - f32(slot));
    if (blade.present <= 0.0)
    {
        return blade;
    }

    var state = pcgHash(tuft.seed ^ (slot * 2654435761u));
    let rim = nextRandom(&state);  // 0 = in the middle of the tuft, 1 = at its rim
    let outward = unitVector(TAU * nextRandom(&state));
    let ownWay = unitVector(TAU * nextRandom(&state)) * TUFT_DISORDER * nextRandom(&state);
    blade.facing = normalize(outward + ownWay + tuft.comb);

    let dead = max(1.0 - tuft.alive, step(1.0 - DEAD_BLADES, nextRandom(&state)));
    var bladeLength = cover.grass.height * tuft.size * mix(0.45, 1.1, nextRandom(&state)) * mix(1.0, 0.75, dead);
    var lean = mix(LEAN_CENTRE, LEAN_RIM, pow(rim, 0.7)) + dead * LEAN_DEAD + (nextRandom(&state) - 0.5) * 0.4;

    // In a tussock the blades are longer, fan out from its middle and lean the more the further out they grow.
    if (tuft.tussock > 0.0)
    {
        let fromMiddle = tuft.centre - tuft.tussockCentre;
        let out_ = saturate(length(fromMiddle) / tuft.tussockReach);
        var away = outward;
        if (length(fromMiddle) > 1e-4)
        {
            away = normalize(fromMiddle);
        }
        // (Not a neat star: as many blades cross the clump as fan out of it.)
        blade.facing = normalize(mix(blade.facing, normalize(away * mix(0.3, 1.0, out_) + ownWay * 0.9), tuft.tussock));
        bladeLength *= mix(1.0, TUSSOCK_LENGTH * mix(0.6, 1.15, nextRandom(&state)) * mix(1.1, 0.8, out_), tuft.tussock);
        lean = mix(lean, mix(0.3, 0.9, out_) + dead * LEAN_DEAD + (nextRandom(&state) - 0.5) * 0.5, tuft.tussock);
    }

    lean = clamp(lean, 0.08, 1.50);

    let reach = bladeLength * sin(lean);
    let rise = bladeLength * cos(lean);
    let forward = level(blade.facing);
    let sideways = level(perpendicular(blade.facing));

    // (A blade starts out steeper than it ends: it leaves the crown going up and bows over.)
    blade.root = onGround(plane, tuft.centre + outward * tuft.radius * rim);
    blade.ground = blade.root.y;
    blade.tip = blade.root + forward * reach + UP * rise;
    blade.bend = blade.root + forward * reach * 0.30 + UP * (rise * 0.90 + reach * 0.18)
               + sideways * (nextRandom(&state) - 0.5) * 0.25 * bladeLength;

    // (Thinned-out lawn far away is drawn with fewer, wider blades that cover the same ground.)
    let widthPick = nextRandom(&state);
    blade.width = mix(BLADE_WIDTH_MIN, BLADE_WIDTH_MAX, widthPick * widthPick) * sqrt(min(tuft.size, 1.2))
                * mix(1.0, 0.6, dead) * widened;
    blade.outline = 0.0;
    blade.roll = (nextRandom(&state) - 0.5) * 0.9;
    blade.twist = (nextRandom(&state) - 0.5) * 1.8;
    blade.canopy = max(cover.grass.height * tuft.size * 0.5 * mix(1.0, TUSSOCK_LENGTH, tuft.tussock), 0.01);

    // A dead blade is straw from the tip down to the crown, which rots brown.
    var living = blade;
    setLivingMaterial(&living, &state, tuft.fresh);
    setDeadMaterial(&blade, &state, 0.7);
    blade.baseColour = mix(blade.tipColour, STRAW_BROWN, 0.7);
    blade.tipStart = 0.1;
    if (dead < 1.0)
    {
        // While a tuft is dying (or coming back) its blades are part-way between the two.
        blade.baseColour = mix(living.baseColour, blade.baseColour, dead);
        blade.tipColour = mix(living.tipColour, blade.tipColour, dead);
        blade.tipStart = mix(living.tipStart, blade.tipStart, dead);
        blade.gloss = mix(living.gloss, blade.gloss, dead);
        blade.glow = mix(living.glow, blade.glow, dead);
    }

    return blade;
}
