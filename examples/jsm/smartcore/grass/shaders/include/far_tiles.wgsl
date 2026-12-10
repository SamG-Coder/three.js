#include "frame.wgsl"
#include "daylight.wgsl"

// The far ground, as the lawn's own passes drew it (Rendering/FarTiles.cs): past a distance the
// ground is cut into square tiles, larger the further off, and each is drawn - every blade on it, lit
// and shaded as near - from where the camera stood, into a picture of its own; and with each pixel,
// how far off the first thing it shows is: the picture in three dimensions. A picture is kept until
// the camera has moved so far that it no longer sees the tile from nearly the same way. Meanwhile a
// view ray from where the camera is now is followed into it - to where it meets the blades the
// picture holds, standing up from their ground - so they keep their height and stand in front of
// one another as they should, and stand up against the sky on a ridge. A new picture fades in over
// what was shown there before.

// Mirrors FarTiles.Sizes and FarTiles.TableSide.
const FAR_SIZES: i32 = 8;
const FAR_TABLE: i32 = 64;

// Mirrors FarTiles.GpuPicture.
struct FarPicture
{
    viewProjection: mat4x4f,  // world -> the picture's clip space
    place: vec4f,             // xy = its first texel's middle in the atlas (uv), zw = from there to its last texel's middle
    tile: vec4i,              // x = its size (-1 if the place is empty), yz = the tile in whole tiles of that size
    from_: vec4i,             // what it fades in from, a quarter of its tile each (x first, then z): 1 + a picture's
                              // number, or 0 for the ground shaded without one
    fade: vec4f,              // x = how far it has faded in, 0 to 1
    eye: vec4f,               // xyz = where it was drawn from, w = its near distance along its view (m)
    forward: vec4f,           // xyz = the way it looked, w = its far distance
};

struct FarTileList
{
    // For each size, a table of FAR_TABLE x FAR_TABLE cells, a tile at cell (x, z) mod FAR_TABLE:
    // 1 + the number of its picture in farPictures, or 0 if there is none.
    farTable: array<i32, FAR_SIZES * FAR_TABLE * FAR_TABLE>,
    farPictures: array<FarPicture>,
};

@group(1) @binding(7) var<storage, read> farTileList: FarTileList;

@group(1) @binding(8) var farAtlas: texture_2d<f32>;

// (Not in the original.) Where the pictures were drawn under a light of their own (frame.bake.w): the
// first atlas holds what each pixel gives back of a white sun, and this one what it gives back of a
// white sky; the light there is at the spot is put on as they are shown.
@group(1) @binding(10) var farAtlasSky: texture_2d<f32>;

// A texel of a picture, under a light.
fn farTexel(at: vec2i, light: Daylight) -> vec3f
{
    let sun = textureLoad(farAtlas, at, 0).rgb;
    if (frame.bake.w < 0.5)
    {
        return sun;   // exactly the light the lawn's own shaders worked out for it, as they drew the picture
    }

    return sun * light.sun + textureLoad(farAtlasSky, at, 0).rgb * light.sky;
}

// How far off the first thing each pixel of the pictures shows is, as a share of its picture's near
// to far distance; 1 where it shows nothing.
@group(1) @binding(9) var farDepth: texture_2d<f32>;

// The colour a picture shows at a point of it: from the texels round it that show something, so that
// at an edge - a ridge against the sky - nothing of the sky behind comes in.
// 'light': the daylight at the spot shown (daylight.wgsl).
fn farColourAt(picture: FarPicture, uv: vec2f, light: Daylight) -> vec3f
{
    let size = vec2f(textureDimensions(farAtlas));
    let texel = (picture.place.xy + uv * picture.place.zw) * size - 0.5;
    let corner = vec2i(floor(texel));
    let part = texel - vec2f(corner);
    var sum = vec3f(0.0);
    var weights = 0.0;
    for (var n = 0; n < 4; n++)
    {
        let at = corner + vec2i(n & 1, n >> 1u);
        let weight = select(1.0 - part.x, part.x, (n & 1) == 1) * select(1.0 - part.y, part.y, (n >> 1u) == 1);
        if (textureLoad(farDepth, at, 0).r < 0.9999 && weight > 0.0)
        {
            sum += farTexel(at, light) * weight;
            weights += weight;
        }
    }

    if (weights > 0.0)
    {
        return sum / weights;
    }

    return farTexel(vec2i(texel + 0.5), light);
}

// The colour a picture shows at a point (projected into it, as its camera saw it).
fn farPictureAt(picture: FarPicture, seen: vec3f, light: Daylight) -> vec3f
{
    let clip = picture.viewProjection * vec4f(seen, 1.0);
    return farColourAt(picture, clamp(clip.xy / max(clip.w, 1e-6) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)), light);
}

// How far along a picture's view (m) the first thing it shows at a point of it lies; -1 if nothing.
fn farDepthAt(picture: FarPicture, uv: vec2f) -> f32
{
    let texel = (picture.place.xy + uv * picture.place.zw) * vec2f(textureDimensions(farDepth));
    let share = textureLoad(farDepth, vec2i(texel), 0).r;
    return select(mix(picture.eye.w, picture.forward.w, share), -1.0, share >= 0.9999);
}

// Where a view ray (from 'eye', 'direction' of length 1) meets what a picture holds, near 't' (m
// along it): true, with 't' and the point of the picture there; false if the picture holds nothing
// there. Seen from where the picture was drawn, the ray runs through one pixel of it, and meets what
// that pixel shows as far off as it is; seen from a little to one side, it crosses a few pixels, and
// a few steps find where.
// 'onGround': the ray meets the ground there, so it meets something; a point that would fall off the
// picture is kept to its edge.
fn farMeet(picture: FarPicture, eye: vec3f, direction: vec3f, onGround: bool, t: ptr<function, f32>, uv: ptr<function, vec2f>) -> bool
{
    *uv = vec2f(0.5);
    let facing = dot(direction, picture.forward.xyz);
    if (facing <= 0.05)
    {
        return false;
    }

    let behind = dot(eye - picture.eye.xyz, picture.forward.xyz);
    for (var step = 0; step < 4; step++)
    {
        let clip = picture.viewProjection * vec4f(eye + direction * *t, 1.0);
        if (clip.w <= 0.0)
        {
            return false;
        }

        *uv = clip.xy / clip.w * 0.5 + 0.5;
        if (any(*uv < vec2f(0.0)) || any(*uv > vec2f(1.0)))
        {
            if (!onGround)
            {
                return false;
            }

            *uv = clamp(*uv, vec2f(0.0), vec2f(1.0));
        }

        let depth = farDepthAt(picture, *uv);
        if (depth < 0.0)
        {
            return false;
        }

        *t = (depth - behind) / facing;
    }

    return true;
}

// A picture's tile: its corner and side (m).
fn farTileOf(picture: FarPicture) -> vec3f
{
    let side = frame.farTiles.y * exp2(f32(picture.tile.x));
    return vec3f(vec2f(picture.tile.yz) * side, side);
}

// The far ground where a view ray meets it - or the far plants it passes through, just over a ridge -
// as the far tiles' pictures show it: how much of its colour they give (1 all of it, 0 none; between,
// while a picture fades in over the ground shaded without one, and where the tiles end), and that
// colour; and 't' moved to where the ray meets the plants (m along the ray from 'eye').
// 't': where the ray meets the ground (onGround), or where it passes nearest over it.
fn farGroundAt(eye: vec3f, direction: vec3f, onGround: bool, t: ptr<function, f32>, colour: ptr<function, vec3f>) -> f32
{
    *colour = vec3f(0.0);
    var seen = eye + direction * *t;
    let sizes = min(i32(frame.farTiles.z), FAR_SIZES);
    for (var size = 0; size < sizes; size++)
    {
        let side = frame.farTiles.y * exp2(f32(size));
        let tile = vec2i(floor(seen.xz / side));
        let entry = farTileList.farTable[(size * FAR_TABLE + (tile.y & (FAR_TABLE - 1))) * FAR_TABLE + (tile.x & (FAR_TABLE - 1))];
        if (entry <= 0)
        {
            continue;
        }

        let picture = farTileList.farPictures[entry - 1];
        if (picture.tile.x != size || picture.tile.y != tile.x || picture.tile.z != tile.y)
        {
            continue;
        }

        var met = *t;
        var uv: vec2f;
        if (!farMeet(picture, eye, direction, onGround, &met, &uv))
        {
            return 0.0;
        }

        *t = met;
        seen = eye + direction * *t;
        let light = daylightAt(seen.xz);
        *colour = farColourAt(picture, uv, light);
        var shown = 1.0;

        // Fading in over what was there: the picture before it of that quarter of the tile, if it holds
        // the point, or else the ground shaded without one.
        let fade = picture.fade.x;
        if (fade < 1.0)
        {
            let inside = (seen.xz - vec2f(tile) * side) / side;
            let from_ = picture.from_[select(0, 1, inside.x >= 0.5) + select(0, 2, inside.y >= 0.5)];
            var held = false;
            if (from_ > 0)
            {
                let before = farTileList.farPictures[from_ - 1];
                let square = farTileOf(before);
                if (before.tile.x >= 0 && all(seen.xz >= square.xy) && all(seen.xz < square.xy + square.z))
                {
                    *colour = mix(farPictureAt(before, seen, light), *colour, fade);
                    held = true;
                }
            }

            shown = select(fade, 1.0, held);
        }

        // Towards where the tiles end, into the ground shaded without them.
        return shown * (1.0 - sstep(0.8 * frame.farTiles.w, frame.farTiles.w, *t));
    }

    return 0.0;
}
