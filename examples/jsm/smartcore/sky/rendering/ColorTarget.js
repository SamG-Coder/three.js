/**
 * Begins rendering into a single colour attachment: overwritten, or drawn over (ColorTarget.cs).
 * The viewport and scissor cover it. End with `pass.end()`.
 *
 * @param {GPUCommandEncoder} encoder
 * @param {GPUTextureView} view
 * @param {boolean} [keep=false] - True to draw over what the image holds (kept, not discarded).
 * @return {GPURenderPassEncoder}
 */
export function beginColorTarget( encoder, view, keep = false, label = undefined ) {

	// (Vulkan's "don't care" is WebGPU's clear: every pass here covers the whole image anyway.)
	return encoder.beginRenderPass( {
		label,
		colorAttachments: [ { view, loadOp: keep ? 'load' : 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ],
	} );

}
