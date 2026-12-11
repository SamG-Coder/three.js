// Run from the repository root with node test/benchmarks/core-performance.js [baseline-checkout].
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function createBenchmarks( root ) {

	const source = pathToFileURL( resolve( root, 'src' ) + '/' );
	const THREE = await import( new URL( 'Three.Core.js', source ) );
	const { default: UniformsGroup } = await import( new URL( 'renderers/common/UniformsGroup.js', source ) );
	const { Matrix4Uniform } = await import( new URL( 'renderers/common/Uniform.js', source ) );
	const { WebGLUniforms } = await import( new URL( 'renderers/webgl/WebGLUniforms.js', source ) );

	const cases = new Map();

	const geometry = new THREE.PlaneGeometry( 20, 20, 256, 256 );
	const triangles = geometry.toNonIndexed();

	cases.set( 'Geometry box', () => geometry.computeBoundingBox() );
	cases.set( 'Geometry sphere', () => geometry.computeBoundingSphere() );
	cases.set( 'Vertex normals (indexed)', () => geometry.computeVertexNormals() );
	cases.set( 'Vertex normals (non-indexed)', () => triangles.computeVertexNormals() );
	cases.set( 'Tangents', () => geometry.computeTangents() );

	const instances = new THREE.InstancedMesh( new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 10000 );
	const matrix = new THREE.Matrix4();

	for ( let i = 0; i < instances.count; i ++ ) {

		matrix.makeRotationY( i * 0.1 ).setPosition( i % 100, Math.floor( i / 100 ), i % 17 );
		instances.setMatrixAt( i, matrix );

	}

	cases.set( 'Instance box', () => instances.computeBoundingBox() );
	cases.set( 'Instance sphere', () => instances.computeBoundingSphere() );

	const points = new THREE.Points( geometry );
	const raycaster = new THREE.Raycaster( new THREE.Vector3( 0, 0, 5 ), new THREE.Vector3( 0.1, 0.2, - 1 ).normalize() );
	raycaster.params.Points.threshold = 0.05;
	const hits = [];

	cases.set( 'Point picking', () => {

		hits.length = 0;
		raycaster.intersectObject( points, false, hits );

	} );

	const skin = new THREE.SkinnedMesh( geometry );
	const bones = Array.from( { length: 4 }, () => new THREE.Bone() );
	const count = geometry.attributes.position.count;
	const indices = new THREE.BufferAttribute( new Uint16Array( count * 4 ), 4 );

	for ( let i = 0; i < count; i ++ ) indices.setXYZW( i, 0, 1, 2, 3 );

	geometry.setAttribute( 'skinIndex', indices );
	geometry.setAttribute( 'skinWeight', new THREE.BufferAttribute( new Float32Array( count * 4 ).fill( 0.25 ), 4 ) );
	skin.bind( new THREE.Skeleton( bones ) );
	bones[ 0 ].matrixWorld.makeRotationX( 0.5 );

	cases.set( 'Skinned bounds', () => skin.computeBoundingBox() );

	const tracks = Array.from( { length: 512 }, ( _, i ) => new THREE.NumberKeyframeTrack( 'joint' + i + '.value', [ 0, 1 ], [ 1, 2 ] ) );
	const clip = new THREE.AnimationClip( 'clip', 1, tracks );

	cases.set( 'Additive clip', () => THREE.AnimationUtils.makeClipAdditive( clip ) );

	const dispatcher = new THREE.EventDispatcher();
	const event = { type: 'update', count: 0 };
	dispatcher.addEventListener( 'update', e => e.count ++ );

	cases.set( '100k events', () => {

		for ( let i = 0; i < 100000; i ++ ) dispatcher.dispatchEvent( event );

	} );

	const group = new UniformsGroup( 'matrices' );

	for ( let i = 0; i < 64; i ++ ) group.addUniform( new Matrix4Uniform( 'm' + i, new THREE.Matrix4() ) );

	cases.set( '1k uniform updates', () => {

		for ( let i = 0; i < 1000; i ++ ) {

			for ( const uniform of group.uniforms ) uniform.value.elements[ 12 ] ++;

			group.update();
			group.clearUpdateRanges();

		}

	} );

	// Measure CPU staging only. No browser or graphics driver is involved.
	const gl = {
		getProgramParameter: () => 1,
		getActiveUniform: () => ( { name: 'modelViewMatrix', type: 0x8b5c, size: 1 } ),
		getUniformLocation: () => 0,
		uniformMatrix4fv() {}
	};
	const uniforms = new WebGLUniforms( gl, {} );

	cases.set( '100k WebGL matrix updates', () => {

		for ( let i = 0; i < 100000; i ++ ) {

			matrix.elements[ 12 ] = i;
			uniforms.setValue( gl, 'modelViewMatrix', matrix );

		}

	} );

	return cases;

}

function measure( run, iterations ) {

	const start = performance.now();

	for ( let i = 0; i < iterations; i ++ ) run();

	return performance.now() - start;

}

function median( values ) {

	values.sort( ( a, b ) => a - b );
	return values[ Math.floor( values.length / 2 ) ];

}

const current = await createBenchmarks( '.' );
const baseline = process.argv[ 2 ] ? await createBenchmarks( process.argv[ 2 ] ) : null;
const results = [];

for ( const [ name, run ] of current ) {

	const variants = baseline ? [ baseline.get( name ), run ] : [ run ];
	const samples = variants.map( () => [] );
	let iterations = 1;

	// Use the same batch size for both versions and alternate which one runs first.
	while ( Math.min( ...variants.map( fn => measure( fn, iterations ) ) ) < 8 ) iterations *= 2;

	for ( let round = 0; round < 19; round ++ ) {

		for ( let i = 0; i < variants.length; i ++ ) {

			const index = ( round + i ) % variants.length;
			const elapsed = measure( variants[ index ], iterations );

			// Discard the first four rounds for warm-up.
			if ( round >= 4 ) samples[ index ].push( elapsed / iterations );

		}

	}

	const times = samples.map( median );
	const result = { name };

	if ( baseline ) result.baselineMs = times[ 0 ].toFixed( 4 );
	result.currentMs = times.at( - 1 ).toFixed( 4 );
	if ( baseline ) result.timeSaved = ( ( 1 - times[ 1 ] / times[ 0 ] ) * 100 ).toFixed( 1 ) + '%';

	results.push( result );

}

console.table( results );
