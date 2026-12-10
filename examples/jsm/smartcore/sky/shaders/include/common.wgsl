const PI: f32 = 3.14159265359;

// (saturate(x) = clamp(x, 0.0, 1.0) is built into WGSL.)

// Maps value from [inMin, inMax] to [outMin, outMax] without clamping.
fn remap(value: f32, inMin: f32, inMax: f32, outMin: f32, outMax: f32) -> f32
{
    return outMin + (value - inMin) / (inMax - inMin) * (outMax - outMin);
}

// Distances along a ray to a sphere centred on the origin: x = entry, y = exit.
// Both are negative if the ray misses or the sphere is behind it; entry is negative if the ray
// starts inside. Uses the cancellation-free form of the quadratic, which matters because
// planet-sized radii sit close to the precision limit of 32-bit floats.
fn raySphere(origin: vec3f, direction: vec3f, radius: f32) -> vec2f
{
    let b = dot(origin, direction);
    let c = dot(origin, origin) - radius * radius;
    let discriminant = b * b - c;
    if (discriminant < 0.0)
    {
        return vec2f(-1.0);
    }

    let q = -(b + select(-1.0, 1.0, b >= 0.0) * sqrt(discriminant));
    if (q == 0.0)
    {
        return vec2f(0.0);
    }

    let t0 = q;
    let t1 = c / q;
    return vec2f(min(t0, t1), max(t0, t1));
}

// Per-pixel random value in [0, 1) used to offset ray-march samples, trading banding for fine
// grain. Plain white noise: unlike ordered dither patterns it has no direction, so it cannot line
// up into stripes.
fn pixelNoise(pixel: vec2f) -> f32
{
    var p = fract(vec3f(pixel.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}
