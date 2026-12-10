// ---- Following a ray over the land ----

// How far a ray is followed (m); past that the land is lost in the haze.
const FARTHEST: f32 = 40000.0;

// A step goes at most this share of the ray's height above the land: little enough that a slope
// as steep as 1.5 in 1 rising ahead of it is not stepped through.
const STEP_SHARE: f32 = 0.4;

// ... and at least this share of the way the ray has come, plus a little: far off, the land is
// coarse, and an exact answer would cost many steps for nothing.
const LEAST_STEP: f32 = 0.006;

// The surface a ray meets: the ground, or water standing on it.
fn surfaceAt(xz: vec2f) -> f32
{
    let land = landAt(xz);
    return land.x + land.y;
}

// How far the plants on the far tiles may stand over the ground (m): a ray passing nearer than this
// over a far ridge may meet them (FarTiles.TallestPlants).
const FAR_PLANTS: f32 = 0.6;

// How far along a ray (from 'eye', 'direction' of length 1) it first meets the land's surface; and,
// ('from_' is how far it is known to be clear of the land - safeReach, below - or 0)
// past where the far tiles start, how near it passes over the land (m), and where.
fn followRay(eye: vec3f, direction: vec3f, from_: f32, met: f32, along: ptr<function, f32>, nearestAlong: ptr<function, f32>, nearestGap: ptr<function, f32>) -> bool
{
    let highest = frame.land.w + 1.0;
    *along = 0.0;
    *nearestAlong = 0.0;
    *nearestGap = 1e9;
    var gap = eye.y - surfaceAt(eye.xz);
    if (gap < 0.0)
    {
        return false;   // the eye is under the land (in a hill, or under water): nothing to see
    }

    if (eye.y > highest)
    {
        // Above everything: nothing to meet until the ray is down to the highest ground.
        if (direction.y >= 0.0)
        {
            return false;
        }

        *along = (eye.y - highest) / -direction.y;
        let there = eye + direction * *along;
        gap = there.y - surfaceAt(there.xz);
    }

    // (Not in the original.) Where it is known to be clear so far, it starts from there - if it is over
    // the land there, which is looked at and not taken on trust.
    if (from_ > *along)
    {
        if (from_ > FARTHEST)
        {
            return false;
        }

        let there = eye + direction * from_;
        let gapThere = there.y - surfaceAt(there.xz);
        if (gapThere >= 0.0)
        {
            *along = from_;
            gap = gapThere;
        }
    }

    // (Not in the original.) And where the land has been drawn as triangles (land_met.vert.wgsl), the
    // ray starts just short of where that says it is - again only if it is over the land there.
    if (met > *along)
    {
        let there = eye + direction * met;
        let gapThere = there.y - surfaceAt(there.xz);
        if (gapThere >= 0.0)
        {
            *along = met;
            gap = gapThere;
        }
    }

    // (The original gives a ray 512 steps from the eye. Skimming over flat ground toward far hills they
    // ran out, and the sky showed at the hills' foot; starting from where the ray is known to be clear,
    // as many steps go much further - and those that still need more are few enough to have them.)
    for (var n = 0; n < 1024; n++)
    {
        let next = *along + max(gap * STEP_SHARE, LEAST_STEP * *along + 0.002);
        let there = eye + direction * next;
        let nextGap = there.y - surfaceAt(there.xz);
        if (nextGap < 0.0)
        {
            // It has passed under between the last two steps: halve the difference until it is
            // small, then take the straight line between the heights on either side.
            var above = *along;
            var below = next;
            var gapAbove = gap;
            var gapBelow = nextGap;
            for (var k = 0; k < 10; k++)
            {
                let middle = 0.5 * (above + below);
                let at = eye + direction * middle;
                let g = at.y - surfaceAt(at.xz);
                if (g < 0.0)
                {
                    below = middle;
                    gapBelow = g;
                }
                else
                {
                    above = middle;
                    gapAbove = g;
                }
            }

            *along = above + (below - above) * gapAbove / max(gapAbove - gapBelow, 1e-9);
            return true;
        }

        *along = next;
        gap = nextGap;
        if (gap < *nearestGap && *along >= frame.farTiles.x)
        {
            *nearestGap = gap;
            *nearestAlong = *along;
        }

        if (*along > FARTHEST || (there.y > highest && direction.y >= 0.0))
        {
            return false;
        }
    }

    return false;
}

// ---- How far a block of pixels' rays are clear of the land (not in the original) ----

// Each pixel followed its ray from the eye, a step at a time - hundreds of steps where it skims the
// ground toward the horizon. Rays of pixels next to each other run side by side, so one ray down the
// middle of a block of them is followed first (reach.frag.wgsl), as far as it stays further from the
// land than the block's rays spread from it - with room to spare for land that rises to one side -
// and every pixel of the block starts from there.

// The pixels each way in a block.
const REACH_BLOCK: i32 = 8;

// How many times further from the land than the rays spread the middle ray must stay: the rays to
// either side are that spread nearer the land at most, and the land under them higher by the spread
// times its slope.
const REACH_ROOM: f32 = 3.0;

// 'spread' is how far the block's rays part from the middle one for each metre they go.
fn safeReach(eye: vec3f, direction: vec3f, spread: f32) -> f32
{
    let highest = frame.land.w + 1.0;
    var along = 0.0;
    var gap = eye.y - surfaceAt(eye.xz);
    if (gap < 0.0 || eye.y > highest)
    {
        return 0.0;   // (the ray itself sees to these)
    }

    for (var n = 0; n < 512; n++)
    {
        let next = along + max(gap * STEP_SHARE, LEAST_STEP * along + 0.002);
        let there = eye + direction * next;
        let nextGap = there.y - surfaceAt(there.xz);

        // Past where the far tiles start a ray wants to know how near it passes over the land, where
        // their plants may stand: it is left to follow that stretch itself.
        var room = REACH_ROOM * spread * next;
        if (next >= frame.farTiles.x - 1.0)
        {
            room += FAR_PLANTS;
        }

        if (nextGap < room)
        {
            return along;
        }

        along = next;
        gap = nextGap;
        if (along > FARTHEST)
        {
            return 2.0 * FARTHEST;   // nothing to meet, for any of them
        }

        if (there.y > highest && direction.y >= 0.0)
        {
            return along;   // (one of them may still be coming down)
        }
    }

    return along;
}
