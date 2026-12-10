// The kinds of bare ground, where it shows between what grows or lies on it. A kind is a number
// (Soil in SmartWorld's GroundCover.cs, and Lawn/LawnLand.cs: the same order); what it looks like
// is here. A spot's ground is one kind, or two mixed (land.wgsl).

struct Soil
{
    colour: vec3f,   // its average colour (linear albedo): the soil's light and dark (ground.wgsl) are scaled to it
    crumbs: f32,     // how lumpy and crumbly its surface is: 1 crumbly earth, 0 smooth
    cracks: f32,     // how cracked its crust is, 0 to 1
};

const SOIL_LOAM: i32 = 0;        // dark crumbly earth: the lawn photographs
const SOIL_CRUST: i32 = 1;       // pale sandy clay baked into a crust: measured against the dead grass beside it (ground photographs 02, 08)
const SOIL_SANDY: i32 = 2;       // grey sandy soil, loose and fine (ground photograph 14: its colour, at the crust's brightness)
const SOIL_SAND: i32 = 3;        // clean pale sand (ground photographs 13, 22: their colour, at a dry sand's brightness)
const SOIL_STONE: i32 = 4;       // rock and scree (not matched to a photograph)
const SOIL_SNOW: i32 = 5;        // snow (not matched to a photograph)

fn soilKind(kind: i32) -> Soil
{
    switch (kind)
    {
        case SOIL_CRUST { return Soil(vec3f(0.235, 0.200, 0.150), 0.35, 0.0); }
        case SOIL_SANDY { return Soil(vec3f(0.150, 0.143, 0.132), 0.55, 0.0); }
        case SOIL_SAND  { return Soil(vec3f(0.360, 0.317, 0.259), 0.15, 0.0); }
        case SOIL_STONE { return Soil(vec3f(0.200, 0.190, 0.180), 0.80, 0.0); }
        case SOIL_SNOW  { return Soil(vec3f(0.800, 0.830, 0.870), 0.10, 0.0); }
        default         { return Soil(vec3f(0.140, 0.118, 0.1055), 1.0, 0.0); }   // loam: halfway between SOIL and SOIL_PALE (materials.wgsl)
    }
}

fn mixSoil(a: Soil, b: Soil, share: f32) -> Soil
{
    return Soil(mix(a.colour, b.colour, share), mix(a.crumbs, b.crumbs, share), mix(a.cracks, b.cracks, share));
}

// Loam, as level lawn has under it.
fn loam() -> Soil
{
    return soilKind(SOIL_LOAM);
}
