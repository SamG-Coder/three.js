/**
 * Loading WGSL shaders for the Smart Core port, and reading out of them what bind group layouts they need.
 *
 * The shaders are a hand port of Smart Core's Vulkan GLSL, file for file (`x.glsl` -> `x.wgsl`,
 * `x.frag` -> `x.frag.wgsl`). WGSL has no preprocessor, so a line
 *
 *     #include "include/land.wgsl"
 *
 * is resolved here, relative to the file it stands in; a file is included once per module, however
 * many files ask for it. `engine/shaders/prelude.wgsl` goes in front of every module.
 *
 * How the GLSL's interface is carried over (the same in every shader, so layouts can be read from
 * the source):
 *  - `layout(set = S, binding = B)` -> `@group(S) @binding(B)`.
 *  - A combined `sampler2D name` at binding B -> the texture `name` at B and, if it is sampled
 *    (not only loaded), its sampler `nameSampler` at B + 32.
 *  - A block of push constants -> a uniform struct at `@group(0) @binding(15)`, bound with a
 *    dynamic offset (see PushConstants in Gpu.js).
 */

const cache = new Map();

// Where the port lies, and - where it has been published with one - all its shaders in one file:
// `shaders.bundle.json` beside its folders, each shader's text by its path from there. One request
// instead of one for every file and include; without it (as the sources lie in a checkout) each is fetched.
const root = new URL( '../', import.meta.url ).href;
let bundle = null;

function bundled() {

	if ( bundle === null ) {

		bundle = fetch( new URL( 'shaders.bundle.json', root ) ).then( response => response.ok ? response.json() : null ).catch( () => null );

	}

	return bundle;

}

async function fetchText( url ) {

	if ( ! cache.has( url ) ) {

		cache.set( url, bundled().then( texts => {

			const text = url.startsWith( root ) ? texts?.[ url.slice( root.length ) ] : undefined;
			if ( text !== undefined ) return text;

			return fetch( url, { cache: 'no-cache' } ).then( response => {

				if ( ! response.ok ) throw new Error( `Shader not found: ${ url }` );
				return response.text();

			} );

		} ) );

	}

	return cache.get( url );

}

const preludeUrl = new URL( './shaders/prelude.wgsl', import.meta.url ).href;

async function resolve( url, seen, lines ) {

	if ( seen.has( url ) ) return;
	seen.add( url );

	const text = await fetchText( url );

	for ( const line of text.split( /\r?\n/ ) ) {

		const include = /^\s*#include\s+"([^"]+)"/.exec( line );

		if ( include ) {

			await resolve( new URL( include[ 1 ], url ).href, seen, lines );

		} else if ( /^\s*#/.test( line ) ) {

			throw new Error( `Unknown directive in ${ url }: ${ line }` );

		} else {

			lines.push( line );

		}

	}

}

/**
 * Loads a shader module's source with its includes resolved and the prelude in front.
 *
 * @param {string|URL} url - The WGSL file.
 * @return {Promise<string>} The whole module's source.
 */
export async function loadShader( url ) {

	const lines = [];
	const seen = new Set();
	await resolve( preludeUrl, seen, lines );
	await resolve( new URL( url, import.meta.url ).href, seen, lines );
	return lines.join( '\n' );

}

const declaration = /@group\(\s*(\d+)\s*\)\s*@binding\(\s*(\d+)\s*\)\s*var\s*(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g;

/**
 * The bindings a module's source declares: one entry per `@group @binding var`.
 *
 * @param {string} code - A module's source (as loadShader returns it).
 * @return {Array<{group: number, binding: number, name: string, entry: Object}>} Each with the part of a GPUBindGroupLayoutEntry that says what kind of thing it is.
 */
export function reflectBindings( code ) {

	const found = [];
	const source = code.replace( /\/\/[^\n]*/g, '' );

	for ( const match of source.matchAll( declaration ) ) {

		const [ , group, binding, space, name, type ] = match;
		found.push( { group: Number( group ), binding: Number( binding ), name, entry: entryFor( space, type.trim(), Number( binding ) ) } );

	}

	return found;

}

export const PushConstantBinding = 15;

function entryFor( space, type, binding ) {

	if ( space ) {

		const parts = space.split( ',' ).map( part => part.trim() );
		if ( parts[ 0 ] === 'uniform' ) return { buffer: { type: 'uniform', hasDynamicOffset: binding === PushConstantBinding } };
		if ( parts[ 0 ] === 'storage' ) return { buffer: { type: parts[ 1 ] === 'read_write' ? 'storage' : 'read-only-storage' } };
		throw new Error( `Unknown address space: ${ space }` );

	}

	if ( type === 'sampler' ) return { sampler: { type: 'filtering' } };
	if ( type === 'sampler_comparison' ) return { sampler: { type: 'comparison' } };

	const storage = /^texture_storage_(1d|2d|2d_array|3d)\s*<\s*(\w+)\s*,\s*(\w+)\s*>$/.exec( type );

	if ( storage ) {

		const access = { write: 'write-only', read: 'read-only', read_write: 'read-write' }[ storage[ 3 ] ];
		return { storageTexture: { access, format: storage[ 2 ], viewDimension: storage[ 1 ].replace( '_', '-' ) } };

	}

	const depth = /^texture_depth_(multisampled_2d|2d_array|2d|cube)$/.exec( type );

	if ( depth ) {

		return depth[ 1 ] === 'multisampled_2d'
			? { texture: { sampleType: 'depth', viewDimension: '2d', multisampled: true } }
			: { texture: { sampleType: 'depth', viewDimension: depth[ 1 ].replace( '_', '-' ) } };

	}

	const texture = /^texture_(multisampled_2d|1d|2d_array|2d|3d|cube_array|cube)\s*<\s*(\w+)\s*>$/.exec( type );

	if ( texture ) {

		const sampleType = { f32: 'float', u32: 'uint', i32: 'sint' }[ texture[ 2 ] ];
		return texture[ 1 ] === 'multisampled_2d'
			? { texture: { sampleType: sampleType === 'float' ? 'unfilterable-float' : sampleType, viewDimension: '2d', multisampled: true } }
			: { texture: { sampleType, viewDimension: texture[ 1 ].replace( '_', '-' ) } };

	}

	throw new Error( `Unknown binding type: ${ type }` );

}

/**
 * Makes the layout of one bind group from every module that uses it: the union of what they declare
 * in that group. (A module declares only the bindings it reads; the group is shared.)
 *
 * @param {GPUDevice} device
 * @param {number} group - The group's number.
 * @param {Array<string>} codes - The sources of the modules that use the group.
 * @param {Object<number, Object>} [overrides] - By binding number, entries to use instead of what the source says (say `{ texture: { sampleType: 'unfilterable-float' } }`).
 * @return {GPUBindGroupLayout}
 */
export function createBindGroupLayout( device, group, codes, overrides = {} ) {

	const entries = new Map();

	for ( const code of codes ) {

		for ( const found of reflectBindings( code ) ) {

			if ( found.group !== group ) continue;

			const entry = overrides[ found.binding ] ?? found.entry;
			const known = entries.get( found.binding );

			if ( known && JSON.stringify( known.kind ) !== JSON.stringify( entry ) ) {

				throw new Error( `Binding ${ group }/${ found.binding } (${ found.name }) is declared in two ways: ${ JSON.stringify( known.kind ) } and ${ JSON.stringify( entry ) }` );

			}

			entries.set( found.binding, { kind: entry, name: found.name } );

		}

	}

	const list = [ ...entries.entries() ].sort( ( a, b ) => a[ 0 ] - b[ 0 ] ).map( ( [ binding, { kind } ] ) => {

		// Whatever stage may read it does; a stage may not write.
		const writes = kind.storageTexture !== undefined && kind.storageTexture.access !== 'read-only' || kind.buffer?.type === 'storage';
		const visibility = writes ? GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT : GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX;
		return { binding, visibility, ...kind };

	} );

	return device.createBindGroupLayout( { label: `group ${ group }`, entries: list } );

}

/**
 * Compiles a module and throws, with the lines at fault, if it does not compile.
 *
 * @param {GPUDevice} device
 * @param {string} code
 * @param {string} label
 * @return {Promise<GPUShaderModule>}
 */
export async function createShaderModule( device, code, label ) {

	const module = device.createShaderModule( { code, label } );
	const info = await module.getCompilationInfo();
	const errors = info.messages.filter( message => message.type === 'error' );

	if ( errors.length > 0 ) {

		const lines = code.split( '\n' );
		const text = errors.slice( 0, 12 ).map( error => `${ label }:${ error.lineNum }:${ error.linePos } ${ error.message }\n    ${ lines[ error.lineNum - 1 ] ?? '' }` ).join( '\n' );
		throw new Error( `Shader ${ label } does not compile (${ errors.length } errors):\n${ text }` );

	}

	return module;

}
