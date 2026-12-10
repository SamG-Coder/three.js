const PI: f32 = 3.14159265359;
const TAU: f32 = 6.28318530718;
const UP: vec3f = vec3f(0.0, 1.0, 0.0);

fn saturate(x: f32) -> f32
{
    return clamp(x, 0.0, 1.0);
}

// Maps value from [inMin, inMax] to [outMin, outMax] without clamping.
fn remap(value: f32, inMin: f32, inMax: f32, outMin: f32, outMax: f32) -> f32
{
    return outMin + (value - inMin) / (inMax - inMin) * (outMax - outMin);
}

fn unitVector(angle: f32) -> vec2f
{
    return vec2f(cos(angle), sin(angle));
}

// The vector turned a quarter turn.
fn perpendicular(v: vec2f) -> vec2f
{
    return vec2f(-v.y, v.x);
}

// A horizontal vector (x, z) as a 3D one.
fn level(v: vec2f) -> vec3f
{
    return vec3f(v.x, 0.0, v.y);
}

fn luminance(colour: vec3f) -> f32
{
    return dot(colour, vec3f(0.2126, 0.7152, 0.0722));
}

// ---- Random numbers ----
// Every plant is made from random numbers that depend only on where it stands, so the same lawn
// comes back however the camera moves and whichever shader asks.

// PCG hash: scrambles one integer into another.
fn pcgHash(value: u32) -> u32
{
    let state = value * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// Start of the random sequence of one grid cell. 'salt' keeps different kinds of plant apart.
fn cellSeed(cell: vec2i, salt: u32) -> u32
{
    return pcgHash(u32(cell.x) + pcgHash(u32(cell.y) + pcgHash(salt)));
}

// Next value of a sequence, uniform in [0, 1).
fn nextRandom(state: ptr<function, u32>) -> f32
{
    *state = pcgHash(*state);
    return f32(*state >> 8u) * (1.0 / 16777216.0);
}
