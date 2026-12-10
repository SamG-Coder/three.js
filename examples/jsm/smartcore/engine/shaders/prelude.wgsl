// In front of every module of the Smart Core port: what GLSL has and WGSL has not, or has differently.

// The shaders were written for GLSL, where a texture may be sampled and a derivative taken
// wherever the code happens to be; WGSL asks for uniform control flow unless told otherwise.
diagnostic(off, derivative_uniformity);

// GLSL's mod(): the remainder that takes the sign of y (WGSL's % takes the sign of x).
fn mod1(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }
fn mod2(x: vec2f, y: f32) -> vec2f { return x - y * floor(x / y); }
fn mod3(x: vec3f, y: f32) -> vec3f { return x - y * floor(x / y); }
fn mod4(x: vec4f, y: f32) -> vec4f { return x - y * floor(x / y); }
fn mod2v(x: vec2f, y: vec2f) -> vec2f { return x - y * floor(x / y); }
fn mod3v(x: vec3f, y: vec3f) -> vec3f { return x - y * floor(x / y); }

// GLSL's smoothstep() as the drivers work it out, edges either way round (WGSL's is undefined,
// and an error where it can be worked out beforehand, unless the first edge is the lower).
fn sstep(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
fn sstep2(a: f32, b: f32, x: vec2f) -> vec2f { let t = clamp((x - a) / (b - a), vec2f(0.0), vec2f(1.0)); return t * t * (3.0 - 2.0 * t); }
fn sstep3(a: f32, b: f32, x: vec3f) -> vec3f { let t = clamp((x - a) / (b - a), vec3f(0.0), vec3f(1.0)); return t * t * (3.0 - 2.0 * t); }
fn sstep4(a: f32, b: f32, x: vec4f) -> vec4f { let t = clamp((x - a) / (b - a), vec4f(0.0), vec4f(1.0)); return t * t * (3.0 - 2.0 * t); }
