// Compresses a far tile's picture (Rendering/FarTiles.cs) to BC6H, the GPU's own format for colours
// brighter than white: each block of 4 x 4 texels becomes 16 bytes - two colours at its ends, and for
// each texel one of sixteen steps between them. It is done as the simplest of BC6H's kinds of block
// (mode 11: one line of colours, its ends kept to 10 bits a channel), the line laid through the
// block's colours where they spread the most.
//
// BC6H works on the bits of half floats taken as whole numbers - roughly the logarithm of the light -
// so the line and the steps are worked out there too.

@group(0) @binding(0) var picture: texture_2d<f32>;

struct Blocks
{
    blocks: array<vec4u>,
};

@group(0) @binding(1) var<storage, read_write> blocksBuffer: Blocks;

struct Compress
{
    blocksAcross: vec2i,  // blocks along x and along y
};

// (Vulkan's push constants: a uniform buffer the host binds with a dynamic offset.)
@group(0) @binding(15) var<uniform> compress: Compress;

// How far along the line each of the sixteen steps is, in 64ths (the BC6H weights for 4-bit steps).
const STEPS = array<f32, 16>(0.0, 4.0, 9.0, 13.0, 17.0, 21.0, 26.0, 30.0, 34.0, 38.0, 43.0, 47.0, 51.0, 55.0, 60.0, 64.0);

const LARGEST: f32 = 31743.0;   // the bits of the largest half float, 65504

fn asBits(colour: vec3f) -> vec3f
{
    let c = clamp(colour, vec3f(0.0), vec3f(65504.0));
    return vec3f(f32(pack2x16float(vec2f(c.r, 0.0)) & 0xFFFFu), f32(pack2x16float(vec2f(c.g, 0.0)) & 0xFFFFu), f32(pack2x16float(vec2f(c.b, 0.0)) & 0xFFFFu));
}

// A channel's end as kept (10 bits), and what it stands for when the block is read back.
fn keep(bits: f32) -> u32
{
    return u32(clamp(round((bits - 15.5) / 31.0), 0.0, 1023.0));
}

fn readBack(kept: u32) -> f32
{
    if (kept == 0u)
    {
        return 0.0;
    }

    if (kept == 1023u)
    {
        return LARGEST;
    }

    let widened = ((kept << 16u) + 0x8000u) >> 10u;
    return f32((widened * 31u) >> 6u);
}

fn put(block: ptr<function, vec4u>, at: ptr<function, u32>, value: u32, count: u32)
{
    for (var n = 0u; n < count; n++)
    {
        (*block)[*at >> 5u] |= ((value >> n) & 1u) << (*at & 31u);
        *at += 1u;
    }
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    let blockAt = vec2i(globalInvocationId.xy);
    if (any(blockAt >= compress.blocksAcross))
    {
        return;
    }

    var texels: array<vec3f, 16>;
    var mean = vec3f(0.0);
    for (var n = 0; n < 16; n++)
    {
        texels[n] = asBits(textureLoad(picture, blockAt * 4 + vec2i(n & 3, n >> 2u), 0).rgb);
        mean += texels[n];
    }

    mean /= 16.0;

    // The way the colours spread the most: a few steps of power iteration on their spread.
    var spreadX = vec3f(0.0);
    var spreadY = vec3f(0.0);
    var spreadZ = vec3f(0.0);
    for (var n = 0; n < 16; n++)
    {
        let d = texels[n] - mean;
        spreadX += d * d.x;
        spreadY += d * d.y;
        spreadZ += d * d.z;
    }

    var axis = vec3f(1.0, 1.0, 1.0);
    for (var k = 0; k < 6; k++)
    {
        let next = spreadX * axis.x + spreadY * axis.y + spreadZ * axis.z;
        let length_ = length(next);
        if (length_ > 1e-6)
        {
            axis = next / length_;
        }
        else
        {
            axis = vec3f(0.57735);
        }
    }

    var low = 1e9;
    var high = -1e9;
    for (var n = 0; n < 16; n++)
    {
        let along = dot(texels[n] - mean, axis);
        low = min(low, along);
        high = max(high, along);
    }

    var first = vec3u(keep((mean + axis * low).r), keep((mean + axis * low).g), keep((mean + axis * low).b));
    var last = vec3u(keep((mean + axis * high).r), keep((mean + axis * high).g), keep((mean + axis * high).b));
    let from_ = vec3f(readBack(first.r), readBack(first.g), readBack(first.b));
    let to = vec3f(readBack(last.r), readBack(last.g), readBack(last.b));

    // Each texel: the step nearest it along the line.
    var steps: array<u32, 16>;
    let line = to - from_;
    let lineSquared = max(dot(line, line), 1e-6);
    for (var n = 0; n < 16; n++)
    {
        let t = clamp(dot(texels[n] - from_, line) / lineSquared, 0.0, 1.0) * 64.0;
        var best = 0u;
        var bestOff = 1e9;
        for (var s = 0u; s < 16u; s++)
        {
            let off = abs(STEPS[s] - t);
            if (off < bestOff)
            {
                bestOff = off;
                best = s;
            }
        }

        steps[n] = best;
    }

    // The first texel's step is kept in three bits: its top bit must be 0, so the ends are swapped if it is not.
    if (steps[0] >= 8u)
    {
        let swap = first;
        first = last;
        last = swap;
        for (var n = 0; n < 16; n++)
        {
            steps[n] = 15u - steps[n];
        }
    }

    var block = vec4u(0u);
    var at = 0u;
    put(&block, &at, 3u, 5u);   // mode 11
    put(&block, &at, first.r, 10u);
    put(&block, &at, first.g, 10u);
    put(&block, &at, first.b, 10u);
    put(&block, &at, last.r, 10u);
    put(&block, &at, last.g, 10u);
    put(&block, &at, last.b, 10u);
    put(&block, &at, steps[0], 3u);
    for (var n = 1; n < 16; n++)
    {
        put(&block, &at, steps[n], 4u);
    }

    blocksBuffer.blocks[blockAt.y * compress.blocksAcross.x + blockAt.x] = block;
}
