// Tiling 2D noise functions used only by noise.comp (never per pixel at run time).
// Every function takes a 'frequency': the number of cells per texture repeat. Lattice coordinates
// are wrapped at that frequency, which is what makes the result tile seamlessly.

// Integer hash: lattice point -> pseudo-random vector in [-1, 1].
fn hash22(p: vec2f) -> vec2f
{
    const K = vec2u(1597334673u, 3812015801u);
    var q = vec2u(vec2i(p)) * K;
    q = (q.x ^ q.y) * K;
    return -1.0 + 2.0 * vec2f(q) * (1.0 / f32(0xffffffffu));
}

// Perlin (gradient) noise, roughly in [-1, 1].
fn gradientNoise(x: vec2f, frequency: f32) -> f32
{
    let cell = floor(x);
    let w = fract(x);
    let u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0); // quintic fade

    let n00 = dot(hash22(mod2(cell + vec2f(0.0, 0.0), frequency)), w - vec2f(0.0, 0.0));
    let n10 = dot(hash22(mod2(cell + vec2f(1.0, 0.0), frequency)), w - vec2f(1.0, 0.0));
    let n01 = dot(hash22(mod2(cell + vec2f(0.0, 1.0), frequency)), w - vec2f(0.0, 1.0));
    let n11 = dot(hash22(mod2(cell + vec2f(1.0, 1.0), frequency)), w - vec2f(1.0, 1.0));

    return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y) * 1.6;
}

// Several octaves of Perlin noise remapped so that 0.5 is the mean, in [0, 1].
fn perlinFbm(uv: vec2f, frequency_: f32, octaves: i32) -> f32
{
    var frequency = frequency_;
    var amplitude = 1.0;
    var total = 0.0;
    var sum = 0.0;
    for (var i = 0; i < octaves; i++)
    {
        sum += amplitude * gradientNoise(uv * frequency + f32(i) * 17.3, frequency);
        total += amplitude;
        frequency *= 2.0;
        amplitude *= 0.55;
    }

    return clamp(0.5 + 0.5 * sum / total * 1.8, 0.0, 1.0);
}

// Inverted Worley (cellular) noise: 1 at a cell's feature point, falling towards 0 between cells.
fn worleyNoise(x: vec2f, frequency: f32) -> f32
{
    let cell = floor(x);
    let w = fract(x);

    var nearest = 1e4;
    for (var dy = -1; dy <= 1; dy++)
    {
    for (var dx = -1; dx <= 1; dx++)
    {
        let neighbour = vec2f(f32(dx), f32(dy));
        let featurePoint = hash22(mod2(cell + neighbour, frequency)) * 0.5 + 0.5 + neighbour;
        let d = w - featurePoint;
        nearest = min(nearest, dot(d, d));
    }
    }

    return clamp(1.0 - sqrt(nearest), 0.0, 1.0);
}
