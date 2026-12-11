# Three.js performance review

[Review the code](https://github.com/SamG-Coder/three.js/compare/19185f4fe895e8fbd8f7c7060b4c02ff2a30c3c3...d36dbcb5431cb1fa92f89d0808ab226c999697dd) · [Raw measurements](measurements.json) · [Build hashes](module-hashes.json) · [Reproduce](#reproduce)

This is a fork-only review of AI-assisted changes. Personal review and testing by the contributor are pending. Results describe the combined changes. Individual commit links below make it possible to inspect each patch separately.

| Revision | Commit |
| --- | --- |
| Measured upstream source | [9acefd93](https://github.com/mrdoob/three.js/commit/9acefd93dade12d1bc5a9216c8c5d179c32fd8bf) |
| Fork PR base | [19185f4f](https://github.com/SamG-Coder/three.js/commit/19185f4fe895e8fbd8f7c7060b4c02ff2a30c3c3) |
| Tested PR head | [d36dbcb5](https://github.com/SamG-Coder/three.js/commit/d36dbcb5431cb1fa92f89d0808ab226c999697dd) |

The base advanced by one workflow-only commit after the measurements. Both upstream revisions have the same source tree. A clean rebuild at the PR head produced byte-identical copies of all five measured ES modules. The scripts and results live on this evidence branch to keep the PR limited to library code and tests.

## Changes by commit

- [EventDispatcher: Skip the listener snapshot for a single listener](https://github.com/SamG-Coder/three.js/commit/ef581f0417bbd4f27d6cc25b100019d40ac66193)
- [AnimationUtils: Index additive clip tracks by type and name](https://github.com/SamG-Coder/three.js/commit/608797f669b676f4cb840a3144e4a46e3db3f4d7)
- [BufferGeometry: Reduce temporary storage for tangents and normals](https://github.com/SamG-Coder/three.js/commit/5261b31f901fc0dcb7b252f288522828e2e3d8b1)
- [Box3: Reduce attribute bounds and transform affine boxes per axis](https://github.com/SamG-Coder/three.js/commit/89dbb5cd134962e80ff8a7d9ba1da1a9bbba4be9)
- [Sphere: Compute the union from the line of centers](https://github.com/SamG-Coder/three.js/commit/c9d48abe631de286fb8e348b28e1964b48c2b8f6)
- [Ray: Compute squared point distance with local coordinates](https://github.com/SamG-Coder/three.js/commit/81138dcfe747dd6db84a9e973f23e0455b83bf21)
- [SkinnedMesh: Apply bone transforms directly to the vertex](https://github.com/SamG-Coder/three.js/commit/6f8cdd56e29f929e40473e6c998159081469e535)
- [WebGLUniforms: Pack and cache matrix elements in one pass](https://github.com/SamG-Coder/three.js/commit/f2ac2238f30d8b9a91ba8be8e64e3383596a9fe6)
- [UniformsGroup: Reuse indexed update ranges across uploads](https://github.com/SamG-Coder/three.js/commit/d36dbcb5431cb1fa92f89d0808ab226c999697dd)

## Rendering

The camera moved around 1,200 rotating boxes with four standard materials, a moving directional light and a hemisphere light. Each renderer ran at 640 × 360 in headless Chrome 158 on an RTX 5080. Each of five trials warmed up both builds for 30 frames apiece, then alternated eight batches of 16 frames. Every frame matched its reference draw and triangle counts. Three captured frames per renderer per trial matched the original pixel for pixel. WebGL also kept the same program count. WebGPU used the NVIDIA adapter.

Timing covers the CPU call to `renderer.render()`. The benchmark waits for GPU work outside the measured region. These measurements do not predict display FPS or GPU execution time.

| CPU submission | Upstream ms | Edited ms | Time saved | Faster trials |
| --- | ---: | ---: | ---: | ---: |
| WebGL median | 1.5800 | 1.3850 | 12.3% | 5/5 |
| WebGL p95 | 2.2400 | 2.1900 | 4.0% | 4/5 |
| WebGPU median | 7.8950 | 7.5175 | 5.4% | 5/5 |
| WebGPU p95 | 12.8200 | 13.4100 | -4.7% | 2/5 |

The two time columns show medians across five trials. Time saved is the median percentage change calculated **within each pair** to reduce sensitivity to background load. This can differ from the ratio of the displayed times. The 95th percentile describes the slow end of the distribution. WebGPU improved at the median in every trial, while its 95th percentile was slower in three trials. This test does not establish a reduction in WebGPU hitches.

## Core operations

Node.js 24.19.0 ran on a Ryzen 7 9800X3D. Each trial calibrated a common batch size, discarded four warm-up rounds and measured 15 alternating pairs. The same aggregation applies as in the browser table. Other processes were active, so small differences and individual runs should be treated with caution.

| Workload | Upstream ms | Edited ms | Time saved | Faster trials |
| --- | ---: | ---: | ---: | ---: |
| Geometry box | 0.6487 | 0.3866 | 44.0% | 3/5 |
| Geometry sphere | 0.9431 | 0.6697 | 21.8% | 4/5 |
| Vertex normals (indexed) | 10.1631 | 6.7738 | 29.6% | 5/5 |
| Vertex normals (non-indexed) | 9.3845 | 7.0527 | 24.8% | 5/5 |
| Tangents | 23.7828 | 19.2752 | 20.0% | 5/5 |
| Instance box | 1.6431 | 0.4225 | 72.9% | 5/5 |
| Instance sphere | 0.5629 | 0.4145 | 30.9% | 5/5 |
| Point picking | 5.1169 | 3.9027 | 23.7% | 5/5 |
| Skinned bounds | 13.8052 | 9.3274 | 31.1% | 5/5 |
| Additive clip | 0.9099 | 0.0784 | 91.1% | 5/5 |
| 100k events | 1.2236 | 0.7167 | 46.3% | 5/5 |
| 1k uniform updates | 7.0223 | 3.2705 | 54.2% | 5/5 |
| 100k WebGL matrix updates | 7.9227 | 4.2040 | 46.4% | 5/5 |

The geometry has 66,049 vertices and 131,072 triangles. The skinning case uses four influences per vertex. Instance bounds cover 10,000 boxes. The additive clip has 512 tracks. The event dispatcher has one listener. Each of the 1,000 uniform updates changes 64 matrices. The WebGL matrix benchmark isolates CPU packing with a stub for the driver call. The browser test exercises the actual graphics API.

## What changed

* Geometry accumulates tangent directions in a single double-precision array. This removes two temporary vectors per vertex. Indexed normals use attribute accessors directly. Non-indexed geometry normalizes once per face at the stored precision.
* Box bounds reduce positions into local extrema. Affine transforms combine independent axis contributions and projective transforms keep the eight-corner calculation. Sphere unions handle containment directly and otherwise use the line through both centers.
* Point picking computes squared distance using local coordinates. CPU skinning applies the inverse bind and bone world matrices directly to the vertex.
* Additive animation indexes target tracks once by type and name. Duplicate tracks preserve first-match semantics. Small clips can pay extra setup cost for the index.
* Event dispatch avoids copying single-listener lists. Multiple listeners keep snapshot semantics.
* Matrix uniforms populate the full-precision comparison cache and Float32 upload buffer in one pass. Common renderer uniform groups reuse ranges indexed by uniform position and suppress duplicates within an upload cycle.

## Checks

* Core lint, changed-test lint, Rollup build and tree-shaking checks passed. QUnit passed 2,125 core and 166 add-on tests with zero failures. The existing `Mesh.raycast` TODO remains.
* A deterministic comparison covered 20,000 boxes, 20,000 ray distances, 20,000 sphere unions, 150 geometries and 10,000 skinning transforms. Box and ray results, geometry bounds, normals and tangents matched exactly. Maximum absolute differences were about 1.42e-14 for sphere unions and 1.07e-14 for skinning.
* Five upstream examples were visually checked in Chrome. They covered additive animation, instance picking, interactive points, WebGPU instance uniforms and instanced skinning. The full example suite and other browsers and GPUs were outside the measured coverage.
* The example coverage check passed. It checks the example index and screenshots. The full browser example suite was not run.
* The core and add-on suites passed again at the PR head. The browser log contained a missing MaterialX fixture request for `texture.test` and Windows reported browser cleanup warnings after QUnit finished.
* Gzipping each new ES module individually and summing the sizes gave a total increase of 1,023 bytes against the same build of the original source.

## Visual evidence

The five original trials checked decoded pixels in memory. The files below come from a separate capture of the same scene at three frame indices. The two PNGs in each comparison were byte-identical, so each link contains one shared image.

| Renderer and frame | SHA-256 for both images |
| --- | --- |
| [webgl-15.png](frames/webgl-15.png) | `14d900a2c8bdd758e1ca30e311be5432e5d2b4f9dd46c5200b6cdf37e6f1d3e1` |
| [webgl-63.png](frames/webgl-63.png) | `d44218b29ad535adb6804330b00aa03a98a206d7975460cffb400225fd75d611` |
| [webgl-111.png](frames/webgl-111.png) | `4354fdbbd8cd732c58451d0e947bdf171011dc76ee5d0a93a0077ffe458b75c1` |
| [webgpu-15.png](frames/webgpu-15.png) | `505b7f963e0114d234e232c148fdfed543d0e9c05123bc1ea890a34109620f53` |
| [webgpu-63.png](frames/webgpu-63.png) | `963cb7ffb71166de086d5effda1c8db6e36ac5229898afa0ddb61c6583c65d15` |
| [webgpu-111.png](frames/webgpu-111.png) | `c737c323a1804fa09877e76f432a4e72b3f56ca87e9e280c6295a9f9b30c5ca0` |

![WebGPU benchmark scene](frames/webgpu-63.png)

Example screenshots from the modified build

- [webgl_animation_skinning_additive_blending](examples/webgl_animation_skinning_additive_blending.png)
- [webgl_instancing_raycast](examples/webgl_instancing_raycast.png)
- [webgl_interactive_points](examples/webgl_interactive_points.png)
- [webgpu_instance_uniform](examples/webgpu_instance_uniform.png)
- [webgpu_skinning_instancing](examples/webgpu_skinning_instancing.png)

## Review notes

* [Event listener snapshots](https://github.com/mrdoob/three.js/issues/16408) protect listeners against changes during dispatch. Check both one-listener and multiple-listener cases.
* [Projective box transforms](https://github.com/mrdoob/three.js/issues/14655) broke in an earlier optimization. This version keeps the eight-corner calculation for non-affine matrices. The additional branch is a trade-off discussed in [PR 28348](https://github.com/mrdoob/three.js/pull/28348).
* Check the first-match behavior for duplicate names and types and [clips with different track counts](https://github.com/mrdoob/three.js/issues/20409).
* Geometry box timings varied substantially across runs. Inspect the slower trials in the raw data. WebGPU tail latency also needs investigation before any claim about reduced hitches.

## Reproduce

Use a fresh checkout of the evidence branch and the two source revisions above. This branch contains the exact PR code plus these benchmark files. The CPU script prints one table per invocation. The browser script checks pixel parity, counts and browser errors and prints JSON. Repeat each timing script five times for the same sample count.

```sh
git clone --single-branch --branch performance-overview-evidence --depth 12 https://github.com/SamG-Coder/three.js.git performance-review
cd performance-review
git worktree add --detach ../three-baseline 19185f4fe895e8fbd8f7c7060b4c02ff2a30c3c3
npm ci
npm run build
(cd ../three-baseline && npm ci && npm run build)
npm test
npm run test-e2e-cov
npm run test-treeshake
node test/benchmarks/performance-overview/compare-results.mjs ../three-baseline
node test/benchmarks/performance-overview/core-performance.js ../three-baseline
node test/benchmarks/performance-overview/renderer-performance.js ../three-baseline
```

Use a machine with a working WebGPU adapter for browser comparisons. Absolute timings depend on the platform and background load. The raw file contains all 13 CPU workload medians per trial and per-frame timing arrays for both renderers and builds.
