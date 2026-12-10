// Lights one blade of grass. A blade is a thin, slightly glossy, slightly translucent ribbon:
//   - the side facing the sun reflects it (matt colour plus a sheen)
//   - the side facing away still glows, because part of the light comes through
//   - the sky and the plants around light whatever the sun does not reach (include/ambient.wgsl)
// How much sun and sky there is at the blade's spot comes from the sky's maps (include/daylight.wgsl),
// so a cloud passing overhead takes the sun off it.

#include "include/shadow.wgsl"
#include "include/ambient.wgsl"

struct FragmentInput
{
    @location(0) inPosition: vec3f,
    @location(1) inNormal: vec3f,
    @location(2) inSide: vec3f,
    @location(3) inRibbon: vec3f,                               // x = across (-1..1), y = along (0..1), z = coverage
    @location(4) @interpolate(flat) inBaseColour: vec3f,
    @location(5) @interpolate(flat) inTipColour: vec3f,
    @location(6) @interpolate(flat) inMaterial: vec4f,          // x = tip start, y = gloss, z = glow, w = canopy height (m)
    @location(7) @interpolate(flat) inLawn: vec4f,              // the lawn where it grows: vitality, cover, vigour, thatch
    @location(8) @interpolate(flat) inGround: vec4f,            // xyz = the colour of the bare ground there, w = the ground's height (m)
};

// A blade is folded along its midrib into a shallow V; this is how far each half tilts.
const FOLD: f32 = 0.45;

// Length of the stretch over which a blade's colour turns into its tip colour.
const TIP_BLEND: f32 = 0.3;

const SHEEN_STRENGTH: f32 = 0.5;

@fragment
fn main(in: FragmentInput) -> @location(0) vec4f
{
    let across = in.inRibbon.x;
    let along = in.inRibbon.y;
    let tipStart = in.inMaterial.x;
    let gloss = in.inMaterial.y;
    let glow = in.inMaterial.z;
    let heightInCanopy = saturate((in.inPosition.y - in.inGround.w) / in.inMaterial.w);

    let toCamera = normalize(frame.cameraPosition.xyz - in.inPosition);
    let toSun = frame.sunDirection.xyz;

    // Both sides of the ribbon are drawn; light the one we are looking at.
    var normal = normalize(in.inNormal - in.inSide * across * FOLD);
    if (dot(normal, toCamera) < 0.0)
    {
        normal = -normal;
    }

    // Colour: the tip colour takes over towards the tip, and the midrib is a little darker.
    var albedo = mix(in.inBaseColour, in.inTipColour, sstep(tipStart, tipStart + TIP_BLEND, along));
    albedo *= 0.86 + 0.14 * sstep(0.0, 0.35, abs(across));

    let light = daylightAt(in.inPosition.xz);
    let sun = light.sun * sunVisibility(in.inPosition, heightInCanopy);
    let facingSun = dot(normal, toSun);

    // Sun on the side we see, and sun on the far side shining through. Light that has passed
    // through a leaf has lost more of the colours the leaf absorbs, so it is more saturated.
    let through = albedo * albedo / max(luminance(albedo), 1e-3);
    var colour = albedo * sun * max(facingSun, 0.0)
               + through * sun * max(-facingSun, 0.0) * glow;

    // Sheen: the waxy surface mirrors the sun over a narrow range of angles.
    let halfway = normalize(toSun + toCamera);
    let power = mix(6.0, 70.0, gloss);
    let mirror = pow(max(dot(normal, halfway), 0.0), power) * (power + 2.0) / 8.0;
    let fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(halfway, toCamera), 0.0), 5.0);
    colour += sun * max(facingSun, 0.0) * mirror * fresnel * gloss * SHEEN_STRENGTH * PI;

    // Everything that does not come straight from the sun.
    colour += albedo * ambientLight(normal, heightInCanopy, Lawn(in.inLawn.x, in.inLawn.y, in.inLawn.z, in.inLawn.w, in.inGround.xyz), light);

    // Alpha becomes the share of the pixel's samples that are written (alpha to coverage).
    return vec4f(colour, in.inRibbon.z);
}
