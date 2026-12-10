// Makes a far tile's picture, just drawn (Rendering/FarTiles.cs), into one colour a pixel - the
// samples of each averaged - and keeps how far off the first thing each pixel shows is: the picture
// in three dimensions (include/far_tiles.wgsl). Before the colours are compressed (far_compress.comp)
// and both are put into the atlases.

@group(0) @binding(0) var drawn: texture_multisampled_2d<f32>;
@group(0) @binding(1) var drawnDepth: texture_depth_multisampled_2d;
@group(0) @binding(2) var flat_: texture_storage_2d<rgba16float, write>;   // the picture, uncompressed

// Each pixel's distance along the picture's view, from its near distance (0) to its far (1, and 1
// where it shows nothing): sixteen bits each, two pixels side by side to a number.
struct Depths
{
    depths: array<u32>,
};

@group(0) @binding(3) var<storage, read_write> depthsBuffer: Depths;

struct Resolve
{
    size: vec2i,    // its texels
    near: f32,      // its near and far distance along its view (m)
    far: f32,
};

// (Vulkan's push constants: a uniform buffer the host binds with a dynamic offset.)
@group(0) @binding(15) var<uniform> resolve: Resolve;

fn keptDepth(texel: vec2i) -> f32
{
    let samples = i32(textureNumSamples(drawnDepth));
    var nearest = 1.0;
    for (var s = 0; s < samples; s++)
    {
        nearest = min(nearest, textureLoad(drawnDepth, texel, s));
    }

    if (nearest >= 1.0)
    {
        return 1.0;   // nothing there
    }

    // (The depth buffer's 0 to 1 back into metres along the view, then into its share of near to far.)
    let metres = resolve.near * resolve.far / (resolve.far - nearest * (resolve.far - resolve.near));
    return clamp((metres - resolve.near) / (resolve.far - resolve.near), 0.0, 0.9998);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) globalInvocationId: vec3u)
{
    let pair = vec2i(globalInvocationId.xy);
    if (pair.x * 2 >= resolve.size.x || pair.y >= resolve.size.y)
    {
        return;
    }

    let samples = i32(textureNumSamples(drawn));
    var depth: vec2f;
    for (var i = 0; i < 2; i++)
    {
        // (Only the samples that meet something: at an edge against nothing - a ridge against the sky -
        // the pixel is that thing's colour, not part sky; whether it is seen is the ground shader's to say.)
        let texel = vec2i(pair.x * 2 + i, pair.y);
        var sum = vec3f(0.0);
        var met = vec3f(0.0);
        var meeting = 0.0;
        for (var s = 0; s < samples; s++)
        {
            let colour = textureLoad(drawn, texel, s).rgb;
            sum += colour;
            if (textureLoad(drawnDepth, texel, s) < 1.0)
            {
                met += colour;
                meeting += 1.0;
            }
        }

        if (meeting > 0.0)
        {
            textureStore(flat_, texel, vec4f(met / meeting, 1.0));
        }
        else
        {
            textureStore(flat_, texel, vec4f(sum / f32(samples), 1.0));
        }
        depth[i] = keptDepth(texel);
    }

    depthsBuffer.depths[pair.y * (resolve.size.x / 2) + pair.x] = pack2x16unorm(depth);
}
