#include "common.wgsl"

// One blade of grass - or strand of thatch, or leaf of a weed: a narrow ribbon bent along a curve.
// plants.wgsl decides what each blade is like; this file turns the description into geometry.
struct Blade
{
    // Shape. The centre line is a quadratic Bezier curve from 'root' to 'tip' that is pulled
    // towards 'bend' on the way.
    root: vec3f,
    bend: vec3f,
    tip: vec3f,
    facing: vec2f,      // unit horizontal direction from the root towards the tip
    width: f32,         // at its widest (m)
    outline: f32,       // 0 = widest near the base, tapering to a point (a growing blade)
                        // 1 = widest in the middle, pointed at both ends (a fallen one)
    roll: f32,          // radians the ribbon is turned about its own length at the root (0 = lying level)
    twist: f32,         // radians it turns further between root and tip
    present: f32,       // 0 = this slot holds no blade, 1 = fully there; in between it is narrower

    // Material.
    baseColour: vec3f,  // albedo at the root (linear RGB)
    tipColour: vec3f,   // albedo at the tip
    tipStart: f32,      // fraction of the length at which the colour starts to turn into tipColour
    gloss: f32,         // 0 = matt, 1 = waxy
    glow: f32,          // share of the light falling on its back that shines through
    canopy: f32,        // height (m) of the plants around it: below that, part of the sky is hidden
    ground: f32,        // height (m) of the ground it grows out of or lies on
};

// A point on a blade's centre line and the ribbon's orientation there.
struct BladePoint
{
    position: vec3f,
    normal: vec3f,      // of the ribbon's face
    side: vec3f,        // unit vector across the ribbon
    halfWidth: f32,     // m
};

// Width at fraction 't' of the length, as a fraction of the widest width.
fn bladeOutline(t: f32, outline: f32) -> f32
{
    let growing = (0.7 + 0.3 * sstep(0.0, 0.3, t)) * (1.0 - pow(t, 5.0));
    let fallen = pow(max(sin(PI * t), 0.0), 0.6);
    return mix(growing, fallen, outline);
}

fn bladePoint(blade: Blade, t: f32) -> BladePoint
{
    let s = 1.0 - t;
    let position = s * s * blade.root + 2.0 * s * t * blade.bend + t * t * blade.tip;
    let tangent = normalize(s * (blade.bend - blade.root) + t * (blade.tip - blade.bend));

    // The ribbon lies level across its direction of travel. Where it stands straight up it has
    // no direction of travel over the ground, so it falls back on the way the blade faces.
    let heading = normalize(tangent.xz + blade.facing * 0.05);
    var side = level(perpendicular(heading));

    // ...and then turns about its own length.
    let angle = blade.roll + blade.twist * t;
    side = normalize(side * cos(angle) + cross(tangent, side) * sin(angle));

    return BladePoint(position, cross(side, tangent), side, 0.5 * blade.width * blade.present * bladeOutline(t, blade.outline));
}
