// Tiling noise functions used only by the noise_*.comp generators (never per pixel at run time).
// Every function takes a 'frequency': the number of cells per texture repeat. Lattice coordinates
// are wrapped at that frequency, which is what makes the result tile seamlessly.

// Integer hash: lattice point -> pseudo-random vector in [-1, 1].
fn hash33(p: vec3f) -> vec3f
{
    const K = vec3u(1597334673u, 3812015801u, 2798796415u);
    var q = vec3u(vec3i(p)) * K;
    q = (q.x ^ q.y ^ q.z) * K;
    return -1.0 + 2.0 * vec3f(q) * (1.0 / f32(0xffffffffu));
}

// Perlin (gradient) noise, roughly in [-1, 1].
fn gradientNoise(x: vec3f, frequency: f32) -> f32
{
    let cell = floor(x);
    let w = fract(x);
    let u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0); // quintic fade

    let n000 = dot(hash33(mod3(cell + vec3f(0.0, 0.0, 0.0), frequency)), w - vec3f(0.0, 0.0, 0.0));
    let n100 = dot(hash33(mod3(cell + vec3f(1.0, 0.0, 0.0), frequency)), w - vec3f(1.0, 0.0, 0.0));
    let n010 = dot(hash33(mod3(cell + vec3f(0.0, 1.0, 0.0), frequency)), w - vec3f(0.0, 1.0, 0.0));
    let n110 = dot(hash33(mod3(cell + vec3f(1.0, 1.0, 0.0), frequency)), w - vec3f(1.0, 1.0, 0.0));
    let n001 = dot(hash33(mod3(cell + vec3f(0.0, 0.0, 1.0), frequency)), w - vec3f(0.0, 0.0, 1.0));
    let n101 = dot(hash33(mod3(cell + vec3f(1.0, 0.0, 1.0), frequency)), w - vec3f(1.0, 0.0, 1.0));
    let n011 = dot(hash33(mod3(cell + vec3f(0.0, 1.0, 1.0), frequency)), w - vec3f(0.0, 1.0, 1.0));
    let n111 = dot(hash33(mod3(cell + vec3f(1.0, 1.0, 1.0), frequency)), w - vec3f(1.0, 1.0, 1.0));

    return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
               mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}

// Inverted Worley (cellular) noise: 1 at a cell's feature point, falling towards 0 between cells.
// Looks like packed round blobs, which is what gives clouds their cauliflower lumps.
fn worleyNoise(x: vec3f, frequency: f32) -> f32
{
    let cell = floor(x);
    let w = fract(x);

    var nearest = 1e4;
    for (var dz = -1; dz <= 1; dz++)
    {
    for (var dy = -1; dy <= 1; dy++)
    {
    for (var dx = -1; dx <= 1; dx++)
    {
        let neighbour = vec3f(f32(dx), f32(dy), f32(dz));
        let featurePoint = hash33(mod3(cell + neighbour, frequency)) * 0.5 + 0.5 + neighbour;
        let d = w - featurePoint;
        nearest = min(nearest, dot(d, d));
    }
    }
    }

    return 1.0 - nearest;
}

// Several octaves of Perlin noise, roughly in [-1, 1].
fn perlinFbm(p: vec3f, frequency_: f32, octaves: i32) -> f32
{
    var frequency = frequency_;
    const gain = 0.5547; // 2^-0.85
    var amplitude = 1.0;
    var sum = 0.0;
    for (var i = 0; i < octaves; i++)
    {
        sum += amplitude * gradientNoise(p * frequency, frequency);
        frequency *= 2.0;
        amplitude *= gain;
    }
    return sum;
}

// Three octaves of Worley noise in [0, 1].
fn worleyFbm(p: vec3f, frequency: f32) -> f32
{
    return clamp(worleyNoise(p * frequency, frequency) * 0.625
               + worleyNoise(p * frequency * 2.0, frequency * 2.0) * 0.25
               + worleyNoise(p * frequency * 4.0, frequency * 4.0) * 0.125, 0.0, 1.0);
}
