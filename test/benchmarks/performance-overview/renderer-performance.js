// Build both checkouts first. Run node test/benchmarks/renderer-performance.js <baseline-checkout>.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import puppeteer from 'puppeteer';

const baseline = process.argv[ 2 ];
assert.ok( baseline, 'Provide the path of a built baseline checkout.' );

// Serve only the renderer modules. Cross-origin isolation enables higher resolution timers.
const server = createServer( ( request, response ) => {

	if ( request.url === '/' ) {

		response.writeHead( 200, {
			'Content-Type': 'text/html',
			'Cross-Origin-Opener-Policy': 'same-origin',
			'Cross-Origin-Embedder-Policy': 'require-corp'
		} );
		response.end( '<!doctype html><link rel="icon" href="data:,"><body></body>' );
		return;

	}

	const match = /^\/(baseline|current)\/(three\.\w+\.js)$/.exec( request.url );

	if ( ! match ) {

		response.writeHead( 404 ).end();
		return;

	}

	const root = match[ 1 ] === 'baseline' ? baseline : '.';

	readFile( join( root, 'build', match[ 2 ] ), ( error, data ) => {

		if ( error ) {

			response.writeHead( 404 ).end();
			return;

		}

		response.writeHead( 200, { 'Content-Type': 'text/javascript' } );
		response.end( data );

	} );

} );

// Executed inside the browser, once per renderer and build.
async function setupScene( variant, api ) {

	const gpu = api === 'webgpu';
	const THREE = await import( '/' + variant + '/three.' + ( gpu ? 'webgpu' : 'module' ) + '.js' );
	const renderer = gpu ? new THREE.WebGPURenderer() : new THREE.WebGLRenderer( { preserveDrawingBuffer: true } );

	renderer.setSize( 640, 360 );
	document.body.appendChild( renderer.domElement );

	if ( gpu ) {

		await renderer.init();
		if ( ! renderer.backend.isWebGPUBackend ) throw new Error( 'WebGPU unavailable' );
		renderer.frameAutoUpdate = false;

	}

	const gl = gpu ? null : renderer.getContext();
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( 48, 640 / 360, 0.1, 200 );
	const geometry = new THREE.BoxGeometry( 0.85, 0.8, 0.85 );
	const materials = [ 0xc7625e, 0x48a999, 0xf4c35a, 0x657ac4 ].map( color => new THREE.MeshStandardMaterial( { color } ) );
	const meshes = [];

	scene.background = new THREE.Color( 0x192437 );
	geometry.computeTangents();

	for ( let i = 0; i < 1200; i ++ ) {

		const mesh = new THREE.Mesh( geometry, materials[ i % 4 ] );
		mesh.position.set( i % 40 - 19.5, Math.sin( i * 0.06 ) * 1.8, Math.floor( i / 40 ) - 14.5 );
		meshes.push( mesh );
		scene.add( mesh );

	}

	const light = new THREE.DirectionalLight( 0xfff5e0, 2.5 );
	light.position.set( 5, 10, 5 );
	scene.add( light, new THREE.HemisphereLight( 0xddeeff, 0x444466, 1.35 ) );

	window.renderFrames = async ( start, count, snapshot ) => {

		const times = [], draws = [];
		let image = null;

		for ( let i = start; i < start + count; i ++ ) {

			const phase = i * 0.04;
			camera.position.set( Math.sin( phase ) * 16, 16 + 3 * Math.sin( phase ), 26 + 8 * Math.cos( phase ) );
			camera.lookAt( 0, 0, 0 );
			light.position.x = Math.sin( phase ) * 9;

			for ( let j = 0; j < meshes.length; j ++ ) meshes[ j ].rotation.y = phase + j * 0.04;

			if ( gpu ) renderer.updateFrame( 1 / 60 );

			const time = performance.now();
			renderer.render( scene, camera );
			times.push( performance.now() - time );

			const info = renderer.info.render;
			draws.push( [ info.drawCalls ?? info.calls, info.triangles, renderer.info.programs?.length ] );

			// Readback and synchronization stay outside the CPU submission timing.
			if ( snapshot && i === start + count - 1 ) image = renderer.domElement.toDataURL();

			if ( gpu ) await renderer.backend.device.queue.onSubmittedWorkDone();
			else gl.finish();

		}

		return { times, draws, image };

	};

	await window.renderFrames( 0, 30, false );

	if ( gpu ) {

		const adapter = renderer.backend.device.adapterInfo;
		return [ adapter.vendor, adapter.architecture, adapter.isFallbackAdapter ];

	}

	const debug = gl.getExtension( 'WEBGL_debug_renderer_info' );
	return gl.getParameter( debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER );

}

function summarize( times ) {

	const sorted = times.slice().sort( ( a, b ) => a - b );
	const middle = sorted.length / 2;

	return {
		median: ( sorted[ middle - 1 ] + sorted[ middle ] ) / 2,
		p95: sorted[ Math.ceil( sorted.length * 0.95 ) - 1 ]
	};

}

async function compare( browser, api ) {

	const pages = {}, adapters = {}, errors = [];
	const samples = { baseline: [], current: [] };

	for ( const variant of [ 'baseline', 'current' ] ) {

		const page = await browser.newPage();
		page.on( 'pageerror', error => errors.push( error.message ) );
		page.on( 'console', message => {

			if ( message.type() === 'error' ) errors.push( message.text() );

		} );

		await page.goto( 'http://127.0.0.1:' + server.address().port );
		adapters[ variant ] = await page.evaluate( setupScene, variant, api );
		pages[ variant ] = page;

	}

	assert.deepEqual( adapters.current, adapters.baseline, 'Both variants must use the same adapter' );

	for ( let batch = 0; batch < 8; batch ++ ) {

		const order = batch % 2 ? [ 'current', 'baseline' ] : [ 'baseline', 'current' ];
		const results = {};

		for ( const variant of order ) {

			const result = await pages[ variant ].evaluate( i => window.renderFrames( i * 16, 16, i % 3 === 0 ), batch );
			samples[ variant ].push( ...result.times );
			results[ variant ] = result;

		}

		assert.deepEqual( results.current.draws, results.baseline.draws, 'Draw counts, triangles and programs must match' );

		if ( results.baseline.image ) {

			const pixels = image => PNG.sync.read( Buffer.from( image.split( ',' )[ 1 ], 'base64' ) ).data;
			const expected = pixels( results.baseline.image );
			assert.ok( new Set( expected ).size > 50, 'The reference image must contain rendered geometry' );
			assert.ok( pixels( results.current.image ).equals( expected ), 'Rendered pixels must match' );

		}

	}

	assert.deepEqual( errors, [] );
	await pages.baseline.close();
	await pages.current.close();

	return { adapter: adapters.current, baseline: summarize( samples.baseline ), current: summarize( samples.current ), samples };

}

let browser;

try {

	await new Promise( resolve => server.listen( 0, '127.0.0.1', resolve ) );
	browser = await puppeteer.launch( {
		headless: true,
		args: [
			'--enable-unsafe-webgpu',
			'--disable-renderer-backgrounding',
			'--disable-background-timer-throttling',
			'--disable-backgrounding-occluded-windows'
		]
	} );

	const report = { browser: await browser.version() };

	for ( const api of [ 'webgl', 'webgpu' ] ) report[ api ] = await compare( browser, api );

	console.log( JSON.stringify( report, null, 2 ) );

} finally {

	if ( browser ) await browser.close();
	server.close();

}
