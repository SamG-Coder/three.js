import { loadShader } from '../../engine/Shaders.js';

/** The WGSL in this module's `shaders` folder, e.g. `load( 'composite.frag.wgsl' )`, with its includes resolved. */
export const CloudShaders = {

	/**
	 * @param {string} name - A file of the `shaders` folder.
	 * @return {Promise<string>} The module's source.
	 */
	load: name => loadShader( new URL( `../shaders/${ name }`, import.meta.url ) ),

	/** The engine's full-screen triangle (ShaderLibrary.FullscreenVertex). */
	loadFullscreenVertex: () => loadShader( new URL( '../../engine/shaders/fullscreen.vert.wgsl', import.meta.url ) ),

};
