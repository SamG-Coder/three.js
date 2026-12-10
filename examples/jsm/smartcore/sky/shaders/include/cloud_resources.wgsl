// Set 1: the textures every cloud shader reads. Include this before the other cloud includes.
// The binding order must match Rendering/Resources/CloudResources.cs.
@group(1) @binding(0) var shapeNoise: texture_3d<f32>;   // see noise_shape.comp
@group(1) @binding(1) var detailNoise: texture_3d<f32>;  // see noise_detail.comp
@group(1) @binding(2) var planarNoise: texture_2d<f32>;  // see noise_planar.comp
@group(1) @binding(3) var weatherMap: texture_2d<f32>;   // see weather.comp
@group(1) @binding(4) var skyView: texture_2d<f32>;      // see skyview.frag

@group(1) @binding(32) var shapeNoiseSampler: sampler;
@group(1) @binding(33) var detailNoiseSampler: sampler;
@group(1) @binding(34) var planarNoiseSampler: sampler;
@group(1) @binding(35) var weatherMapSampler: sampler;
@group(1) @binding(36) var skyViewSampler: sampler;
