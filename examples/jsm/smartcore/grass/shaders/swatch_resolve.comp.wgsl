// Turns a square of ground drawn from straight above in full detail (Rendering/GroundSwatches.cs)
// into one layer of the swatches: the samples of each pixel averaged, and the square made to repeat
// without a seam - it is drawn a little larger than a swatch, and the extra at one side is faded into
// the start of the other, both ways.

@group(0) @binding(0) var drawn: texture_multisampled_2d<f32>;
@group(0) @binding(1) var swatches: texture_storage_2d_array<rgba16float, write>;

struct Resolve
{
    layer: i32,         // the swatch being written
    side: i32,          // its texels along a side
    drawnPixels: i32,   // the drawn square's pixels along a side
    tile: f32,          // what a swatch covers (m)
    drawnSize: f32,     // what the drawn square covers (m): more than a swatch, by the band faded across
};

// (Vulkan's push constants: a uniform buffer the host binds with a dynamic offset.)
@group(0) @binding(15) var<uniform> resolve: Resolve;

fn drawnAt(metres: vec2f) -> vec3f
{
    let pixel = clamp(vec2i(metres / resolve.drawnSize * f32(resolve.drawnPixels)), vec2i(0), vec2i(resolve.drawnPixels - 1));
    let samples = i32(textureNumSamples(drawn));
    var sum = vec3f(0.0);
    for (var s = 0; s < samples; s++)
    {
        sum += textureLoad(drawn, pixel, s).rgb;
    }

    return sum / f32(samples);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    let texel = vec2i(globalInvocationId.xy);
    if (any(texel >= vec2i(resolve.side)))
    {
        return;
    }

    let at = (vec2f(texel) + 0.5) / f32(resolve.side) * resolve.tile;
    let band = resolve.drawnSize - resolve.tile;
    let own = vec2f(select(1.0, at.x / band, at.x < band), select(1.0, at.y / band, at.y < band));
    let colour = own.x * own.y * drawnAt(at)
               + (1.0 - own.x) * own.y * drawnAt(at + vec2f(resolve.tile, 0.0))
               + own.x * (1.0 - own.y) * drawnAt(at + vec2f(0.0, resolve.tile))
               + (1.0 - own.x) * (1.0 - own.y) * drawnAt(at + vec2f(resolve.tile));
    textureStore(swatches, texel, resolve.layer, vec4f(colour, 1.0));
}
