/**
 * How the main cloud layer is rendered.
 *
 * (The original has a second way, PathTraced, which follows light through many bounces inside
 * the clouds using hardware ray queries. WebGPU has none, so only the fast renderer is ported:
 * CloudSky.supportsPathTracing is false and anything else asked for is drawn fast, as the
 * original does on a GPU without ray tracing.)
 */
export const RenderQuality = Object.freeze( {

	/** One ray-march per pixel; multiple scattering is approximated by a formula. No noise, no history. */
	Fast: 'fast',

} );
