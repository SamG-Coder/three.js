// The shade of solid things (SmartEngine, Graphics/Vulkan/SolidShadows.cs): whether the sun
// reaches a point past the walls, slabs and whatever else is solid. Shared by every module that
// is lit by the sun. The including shader declares the map and has the numbers that go with it:
//
//     @group(...) @binding(B) var solidShadeMap: texture_depth_2d;
//     @group(...) @binding(B + 32) var solidShadeMapSampler: sampler_comparison;
//
// and passes them here.

const SHADE_LIFT: f32 = 1.2;      // a point is lifted off its surface by this many texels of the map before it is looked up,
                                   // and by more the more the surface slants from the sun: a surface must not shade itself
const SHADE_FADE: f32 = 0.85;     // shade starts to fade out this share of the way to where the map ends
const SHADE_SPREAD: f32 = 0.25;   // how much further apart the lookups are for each unit the surface slants from the sun

// Share of the sun's light that solid things let through to a point: 1 in the open, 0 in their shade.
// map       depth of everything solid as the sun sees it (and mapSampler, the sampler that compares with it)
// toMap     world -> the map's clip space
// settings  x = 1 / the map's size in texels, y = metres a texel covers, z = how far from 'middle' the map reaches (m),
//           w = 0 if nothing casts any shade at all
// middle    middle of the ground the map covers (x, z)
// position  the point (world, m), normal its surface's
// facing    how squarely the surface faces the sun: the cosine of the angle between its normal and the sun
fn sunPastSolids(map: texture_depth_2d, mapSampler: sampler_comparison, toMap: mat4x4f, settings: vec4f, middle: vec2f, position: vec3f, normal: vec3f, facing: f32) -> f32
{
    if (settings.w <= 0.0 || facing <= 0.0)
    {
        return 1.0;
    }

    let slant = sqrt(max(1.0 - facing * facing, 0.0)) / max(facing, 0.15);
    let clip = toMap * vec4f(position + normal * (settings.y * SHADE_LIFT * (1.0 + slant)), 1.0);
    let at = vec3f(clip.xy * 0.5 + 0.5, min(clip.z, 1.0));

    // Nine filtered lookups a texel apart: an edge about three texels soft, which hides the map's grid.
    // Where the sun only grazes the surface a texel of the map is drawn out long across it, and the
    // steps of the grid with it: there the lookups are spread further apart, by as much.
    let spread = settings.x * (1.0 + SHADE_SPREAD * min(slant, 4.0));
    var lit = 0.0;
    for (var y = -1; y <= 1; y++)
    {
        for (var x = -1; x <= 1; x++)
        {
            // (Vulkan's sampler has a white border - everything outside the map is lit; WebGPU has no border.)
            let uv = at.xy + vec2f(f32(x), f32(y)) * spread;
            lit += select(1.0, textureSampleCompareLevel(map, mapSampler, uv, at.z), all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)));
        }
    }

    let fade = sstep(SHADE_FADE * settings.z, settings.z, distance(position.xz, middle));
    return mix(lit / 9.0, 1.0, fade);
}
