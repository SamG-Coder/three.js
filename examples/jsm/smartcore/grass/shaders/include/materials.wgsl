#include "lawn.wgsl"
#include "common.wgsl"

// The colours of everything on the lawn (albedo, linear RGB), in one place so that they can be
// tuned against photographs together.

const LEAF_DEEP: vec3f = vec3f(0.085, 0.140, 0.040);    // older blades in the middle of a tuft
const LEAF_BRIGHT: vec3f = vec3f(0.200, 0.255, 0.080);  // young growth
const WEED_LEAF: vec3f = vec3f(0.070, 0.115, 0.055);    // greyer and bluer than grass

const STRAW_PALE: vec3f = vec3f(0.78, 0.64, 0.41);      // bleached by the sun
const STRAW_GOLD: vec3f = vec3f(0.58, 0.41, 0.195);
const STRAW_GREY: vec3f = vec3f(0.37, 0.31, 0.23);      // weathered
const STRAW_BROWN: vec3f = vec3f(0.25, 0.15, 0.07);     // rotting, and the crowns of dead tufts

const SOIL: vec3f = vec3f(0.105, 0.086, 0.078);         // dry, crumbly earth
const SOIL_PALE: vec3f = vec3f(0.175, 0.150, 0.133);    // dust, and the tops of clods
const LITTER: vec3f = vec3f(0.480, 0.380, 0.210);       // chaff: crumbs of dead grass lying on the surface

// The average colour of the loam the lawn grows on (soils.wgsl): the bare ground of any other
// kind is the soil's own light and dark scaled by its colour over this.
const GROUND_LOAM: vec3f = 0.5 * (SOIL + SOIL_PALE);

fn soilTint(colour: vec3f) -> vec3f
{
    return colour / GROUND_LOAM;
}

// ---- What lies on the ground, and the plants other than grass (litter.wgsl, herbs.wgsl) ----

const LEAF_LITTER_PALE: vec3f = vec3f(0.46, 0.35, 0.22);   // fallen leaves, dried pale (the ground photographs: gum leaves)
const LEAF_LITTER_RED: vec3f = vec3f(0.34, 0.19, 0.11);    // ... reddened
const LEAF_LITTER_GREY: vec3f = vec3f(0.30, 0.27, 0.22);   // ... weathered grey
const BARK_PALE: vec3f = vec3f(0.26, 0.24, 0.21);          // bark chips, the weathered faces (ground photograph 15)
const BARK_DARK: vec3f = vec3f(0.07, 0.055, 0.045);        // ... and the fresh or damp ones
const CREEPER_DEEP: vec3f = vec3f(0.060, 0.130, 0.040);    // the small leaves of creeping groundcover (ground photograph 11)
const CREEPER_BRIGHT: vec3f = vec3f(0.130, 0.235, 0.065);
const FLOWER_WHITE: vec3f = vec3f(0.72, 0.68, 0.74);       // its flower heads, white tinged lilac (ground photographs 01, 05)
const GRAVEL_OCHRE: vec3f = vec3f(0.42, 0.28, 0.12);       // small stones: rounded, ochre and orange (ground photographs 19, 20)
const GRAVEL_GREY: vec3f = vec3f(0.30, 0.29, 0.27);
const STONE_QUARTZ: vec3f = vec3f(0.48, 0.46, 0.42);       // stones of a few centimetres: white quartz, dusty (ground photograph 12)
const STONE_YELLOW: vec3f = vec3f(0.44, 0.33, 0.17);       // ... stained yellow
const STONE_RUST: vec3f = vec3f(0.28, 0.16, 0.08);         // ... and rust

// One of the colours dead grass takes; 'pick' in [0, 1).
fn strawColour(pick: f32) -> vec3f
{
    if (pick < 0.45)
    {
        return mix(STRAW_PALE, STRAW_GOLD, pick / 0.45);
    }

    if (pick < 0.82)
    {
        return mix(STRAW_GOLD, STRAW_GREY, (pick - 0.45) / 0.37);
    }

    return mix(STRAW_GREY, STRAW_BROWN, (pick - 0.82) / 0.18);
}

// The colour of what lies on the ground at a spot - thatch, with soil showing through where it
// is thin - and of the plants standing on it, each taken as a whole.
fn lawnFloorAlbedo(lawn: Lawn) -> vec3f
{
    return mix(SOIL * soilTint(lawn.soil), mix(STRAW_PALE, STRAW_GREY, 0.5), lawn.thatch * 0.85);
}

fn lawnPlantAlbedo(lawn: Lawn) -> vec3f
{
    let living = mix(LEAF_DEEP, LEAF_BRIGHT, 0.5);
    let dead = mix(STRAW_GOLD, STRAW_GREY, 0.4);
    return mix(dead, living, lawn.vitality);
}

// The colour of a stretch of lawn taken as a whole: the tint of the light that the lawn hands
// on between its own blades.
fn lawnAlbedo(lawn: Lawn) -> vec3f
{
    return mix(lawnFloorAlbedo(lawn), lawnPlantAlbedo(lawn), saturate(lawn.cover * 1.3));
}
