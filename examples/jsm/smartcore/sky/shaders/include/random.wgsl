// Random numbers for the path tracer. A sequence is a single uint of state; every pixel gets its
// own sequence each frame, so the noise is different everywhere and averages out over frames.

// PCG hash: scrambles one integer into another.
fn pcgHash(value: u32) -> u32
{
    let state = value * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// Start of the sequence for one pixel in one frame.
fn randomSeed(pixel: vec2i, frameNumber: u32) -> u32
{
    return pcgHash(u32(pixel.x) + pcgHash(u32(pixel.y) + pcgHash(frameNumber)));
}

// Next value of a sequence, uniform in [0, 1).
fn randomFloat(state: ptr<function, u32>) -> f32
{
    *state = pcgHash(*state);
    return f32(*state >> 8u) * (1.0 / 16777216.0);
}
