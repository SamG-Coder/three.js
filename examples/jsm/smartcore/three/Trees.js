// Trees on the land, drawn by three.js (not in the original, which has none).
//
// The trees are SmartImposter's (Quixel Megascans plants, as that project's pack has them): each
// kind as it is modelled - a few meshes, and the several hundred parts a tree is put together from -
// with two of the pack's reduced trees and its leaf and bark colour maps, cut out of the pack into
// one file a kind (`<kind>.bin`, or packed `<kind>.bin.gz`, and `<kind>.json`). The files are served
// by the scene's own site only: where they are not found the scene has no trees.
//
// They stand in a three.js ImpostorForest (objects/ImpostorForest.js), which draws each tree as what
// its size on the screen asks for:
//  - as it is modelled, near the camera: three.js's meshlet pipeline (MeshletDrawingPipeline) makes
//    the levels of detail and leaves out what is hidden;
//  - as one of the reduced trees, further off;
//  - as its impostor, far away: the tree pictured from all round (utils/OctahedralImpostorAtlas.js)
//    and a box about it, each pixel of which follows its ray through the nearest picture to the spot
//    of the tree it meets - SmartImposter's way.
// All are lit alike: by the scene's own maps of the sun's and the sky's light on the ground, and by
// how much of that reaches a spot inside its tree (_lightInside).
//
// They are drawn into an image of their own, with the scene's camera, which the scene lays over
// itself by depth (core/Renderer.js, setOver). Their shade is drawn the same way, as the sun sees
// the trees round the camera, and handed to the lawn as the shade of solid things (setSolidShade):
// it falls on the grass and on the trees themselves.

import * as THREE from 'three';
import { abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, min, screenCoordinate, screenSize, select, sign, dot, float, fract, int, ivec2, max, mix, normalWorldGeometry, normalize, positionLocal, positionView, positionWorld, sin, smoothstep, step, texture3D, textureLoad, varying, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { ImpostorForest } from 'three/addons/objects/ImpostorForest.js';
import { OctahedralImpostorAtlas } from 'three/addons/utils/OctahedralImpostorAtlas.js';

/** The side of the map the trees' shade is drawn into (texels). */
const ShadeSize = 4096;

/** How far round the camera the trees' shade is drawn (m), and how far the camera goes before it is drawn again. */
const ShadeReach = 232;
const ShadeStep = 32;

/** How high the trees' shade map reaches above and below the camera (m). */
const ShadeHigh = 120;

/** A tree is drawn as its impostor once the sphere round it is smaller than this on the trees' image (pixels of it, which are half the scene's). */
const ImpostorRadius = 110;

/** The impostors: how wide a view of a tree is (texels), and from how many sides and heights it is pictured. */
/** A reduced tree is drawn from where a cell of the grid it was reduced on is this many pixels of the trees' image. */
const CoarseCell = 2;

/** How much of what SmartImposter's measure of the light through a leaf says is taken here (its light is measured otherwise than this scene's: all of it is far too bright). */
const ThroughShare = 0.2;

/** How much of the sky and of the sun reaches the spots inside a tree: kept, for each kind, in a block of so many cells a side round it, found by looking at the tree from so many sides. */
const LightCells = 32, LightSides = 24, LightView = 192;

const ImpostorWidth = 128, ImpostorSides = 12;

// As the pack's shaders have a tint (Unreal's: a half is none).
const tinted = tint => tint.map( value => 1 + 0.6 * ( Math.min( Math.max( value * 2, 0 ), 2 ) - 1 ) );

export class Trees {

	/**
	 * @param {THREE.WebGPURenderer} renderer
	 * @param {string|URL} folder - Where the kinds' files are.
	 * @param {Array<Object>} planted - The trees: `kind` (a file's name, as 'english_oak'), `position` (its
	 * foot: x, y, z; m), `turn` (about its height, radians), `scale`, `tint` (three numbers its colours are multiplied by).
	 * @return {Promise<Trees>}
	 */
	static async load( renderer, folder, planted ) {

		const kinds = [ ...new Set( planted.map( tree => tree.kind ) ) ];
		const files = await Promise.all( kinds.map( async kind => {

			// (The kind's file is packed - gzip - where it is served so: `<kind>.bin.gz`; else as it is.)
			const meta = await fetch( new URL( `${ kind }.json`, folder ) ).then( response => {

				if ( ! response.ok ) throw new Error( `Trees: ${ kind }.json not found` );
				return response.json();

			} );
			const packed = await fetch( new URL( `${ kind }.bin.gz`, folder ) );
			let data;
			if ( packed.ok && typeof DecompressionStream !== 'undefined' ) {

				const bytes = new Uint8Array( await packed.arrayBuffer() );

				// (A server may have unpacked it on the way, saying so: then it is not gzip any more.)
				data = bytes[ 0 ] === 0x1f && bytes[ 1 ] === 0x8b
					? await new Response( new Blob( [ bytes ] ).stream().pipeThrough( new DecompressionStream( 'gzip' ) ) ).arrayBuffer()
					: bytes.buffer;

			} else {

				const plain = await fetch( new URL( `${ kind }.bin`, folder ) );
				if ( ! plain.ok ) throw new Error( `Trees: ${ kind }.bin not found` );
				data = await plain.arrayBuffer();

			}

			return { kind, meta, data };

		} ) );
		const trees = new Trees( renderer, planted.length );
		await trees._plant( files, planted );
		return trees;

	}

	constructor( renderer, count ) {

		this.renderer = renderer;
		this.count = count;

		// ---- The light, as the scene has it: told every frame (draw).
		this._toSun = uniform( new THREE.Vector3( 0, 1, 0 ) );
		this._lightMiddle = uniform( new THREE.Vector2() );
		this._lightScale = uniform( 1 / 12000 );
		this._sunOnGround = new THREE.ExternalTexture();
		this._skyOnGround = new THREE.ExternalTexture();
		this._toShade = uniform( new THREE.Matrix4() );
		this._shadeLift = uniform( 0.1 );      // how far a spot is lifted off its surface before its shade is looked up (m)
		this._shadeTowardSun = uniform( 0.3 ); // ... and how far toward the sun (m)
		this._shadeSlack = uniform( 0.001 );   // ... and how much nearer the sun than what the map holds it may be, of the map's depth

		// The image their shade is drawn into: their depth as the sun sees them.
		this._shade = new THREE.RenderTarget( ShadeSize, ShadeSize, { depthTexture: new THREE.DepthTexture( ShadeSize, ShadeSize ), samples: 0 } );
		this._shade.texture.name = 'trees shade';
		this._shadeCamera = new THREE.OrthographicCamera( - 1, 1, 1, - 1, 0.1, 100 );
		this._shadeSun = new THREE.Vector3();
		this._shadeDrawn = false;

		// (The shade is drawn with no light worked out - and without reading the image it is drawn into.)
		const shadeMaterial = new THREE.MeshBasicNodeMaterial();
		shadeMaterial.side = THREE.DoubleSide;
		shadeMaterial.colorNode = vec4( 0, 0, 0, 1 );
		this._shadeMaterial = shadeMaterial;

		// ---- The trees: a forest of the kinds (planted by _plant).
		this.scene = new THREE.Scene();
		this.forest = new ImpostorForest();
		this._frame = uniform( 0 );
		this._far = [];   // (the impostors' meshes: left out where the trees' shade is drawn)
		this.scene.add( this.forest );
		this._shadeMiddle = new THREE.Vector3( Infinity, 0, Infinity );

		/** The triangles of all the trees as they are modelled: what there would be to draw with no levels of detail and no impostors. */
		this.modelled = 0;

		// ---- The image the trees are drawn into, the size of the scene; and the camera, which is the scene's.
		this._target = null;
		this._camera = new THREE.PerspectiveCamera();
		this._camera.matrixAutoUpdate = false;
		this._camera.matrixWorldAutoUpdate = false;
		this._camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
		this._handed = null;

	}

	// Plants the trees: for every kind a mesh to each of its meshes, drawn once for every part of the tree; its reduced trees; and its impostor.
	async _plant( files, planted ) {

		const turned = new THREE.Quaternion(), up = new THREE.Vector3( 0, 1, 0 );

		for ( const { kind, meta, data } of files ) {

			const trees = planted.filter( tree => tree.kind === kind );
			const section = ( name, Type ) => new Type( data, meta.sections[ name ].offset, meta.sections[ name ].bytes / Type.BYTES_PER_ELEMENT );
			const positions = section( 'positions', Float32Array ), normals = section( 'normals', Int8Array ), uvs = section( 'uvs', Float32Array );
			const kindsOfCorner = section( 'kinds', Uint8Array ), indices = section( 'indices', Uint32Array ), parts = new DataView( data, meta.sections.parts.offset, meta.sections.parts.bytes );
			const { albedo, leaf } = this._colours( meta, data );
			const through = vec3( ...( meta.through ?? [ 2.2, 2.5, 0.9 ] ) );

			// How much light reaches the spots inside the tree (SmartImposter keeps the like in its impostors'
			// pictures, and its near trees borrow it from there): a block of cells round the tree, each holding
			// how much of all round is open from it and which way most of that lies - filled below, once the
			// tree is there to be looked at. A spot of a tree drawn as it is modelled finds its place in the
			// block through its tree's place in the world, kept in an image, a row to a tree.
			const middle = new THREE.Vector3( ...meta.centre ), reach = meta.radius;
			const block = new THREE.Data3DTexture( new Uint8Array( LightCells ** 3 * 4 ).fill( 255 ), LightCells, LightCells, LightCells );
			block.format = THREE.RGBAFormat; block.type = THREE.UnsignedByteType;
			block.minFilter = block.magFilter = THREE.LinearFilter;
			block.wrapS = block.wrapT = block.wrapR = THREE.ClampToEdgeWrapping;
			block.needsUpdate = true;
			const inBlock = spot => texture3D( block, spot.sub( vec3( middle.x, middle.y, middle.z ) ).div( 2 * reach ).add( 0.5 ) );

			const places = new THREE.DataTexture( new Float32Array( Math.max( trees.length, 1 ) * 16 ), 4, Math.max( trees.length, 1 ), THREE.RGBAFormat, THREE.FloatType );
			places.minFilter = places.magFilter = THREE.NearestFilter;
			const row = k => textureLoad( places, ivec2( k, int( attribute( 'copy', 'float' ).add( 0.5 ) ) ) );
			const inWorld = vec4( positionWorld, 1 );
			const inTree = varying( vec3( dot( row( 0 ), inWorld ), dot( row( 1 ), inWorld ), dot( row( 2 ), inWorld ) ) );
			const sunInTree = varying( normalize( vec3( dot( row( 0 ).xyz, this._toSun ), dot( row( 1 ).xyz, this._toSun ), dot( row( 2 ).xyz, this._toSun ) ) ) );

			const material = this._material( meta.species, albedo, leaf, normalWorldGeometry, inBlock( inTree ), sunInTree, through );
			this.modelled += meta.triangles * trees.length;

			const tree = new THREE.Group();
			const build = ( table, material, group, picture ) => table.forEach( ( mesh, m ) => {

				const partsOfMesh = [];
				for ( let n = 0; n < meta.parts; n ++ ) {

					if ( parts.getUint32( n * 52, true ) !== m ) continue;

					// (part -> tree, three rows of four)
					const v = k => parts.getFloat32( n * 52 + 4 + k * 4, true );
					partsOfMesh.push( new THREE.Matrix4().set( v( 0 ), v( 1 ), v( 2 ), v( 3 ), v( 4 ), v( 5 ), v( 6 ), v( 7 ), v( 8 ), v( 9 ), v( 10 ), v( 11 ), 0, 0, 0, 1 ) );

				}

				if ( partsOfMesh.length === 0 ) return;

				const geometry = new THREE.BufferGeometry();
				geometry.setAttribute( 'position', new THREE.BufferAttribute( positions.subarray( mesh.vertexAt * 3, ( mesh.vertexAt + mesh.vertices ) * 3 ), 3 ) );

				// (The normals are kept as bytes, four to a corner; three.js's meshlets want them as numbers, three.)
				const normal = new Float32Array( mesh.vertices * 3 );
				for ( let n = 0; n < mesh.vertices; n ++ ) {

					const from = ( mesh.vertexAt + n ) * 4;
					normal[ n * 3 ] = normals[ from ] / 127; normal[ n * 3 + 1 ] = normals[ from + 1 ] / 127; normal[ n * 3 + 2 ] = normals[ from + 2 ] / 127;

				}

				geometry.setAttribute( 'normal', new THREE.BufferAttribute( normal, 3 ) );
				geometry.setAttribute( 'uv', new THREE.BufferAttribute( uvs.subarray( mesh.vertexAt * 2, ( mesh.vertexAt + mesh.vertices ) * 2 ), 2 ) );
				geometry.setAttribute( 'kind', new THREE.BufferAttribute( kindsOfCorner.subarray( mesh.vertexAt * 4, ( mesh.vertexAt + mesh.vertices ) * 4 ), 4, true ) );
				geometry.setIndex( new THREE.BufferAttribute( indices.subarray( mesh.indexAt, mesh.indexAt + mesh.indices ), 1 ) );
				geometry.computeBoundingSphere();
				geometry.computeBoundingBox();

				const drawn = new THREE.InstancedMesh( geometry, material, partsOfMesh.length );
				drawn.name = `${ kind } ${ m }`;
				partsOfMesh.forEach( ( part, n ) => drawn.setMatrixAt( n, part ) );
				group.add( drawn );

				for ( const part of picture === null ? [] : partsOfMesh ) {

					const one = new THREE.Mesh( geometry, pictured );
					one.matrixAutoUpdate = false;
					one.matrix.copy( part );
					picture.add( one );

				}

			} );

			build( meta.meshes, material, tree, null );

			// Between the tree as it is modelled and its impostor, the pack's own reduced trees: three.js's
			// meshlets get no simpler than a sixty-fourth or so of every part, which for a tree of hundreds of
			// parts is still some hundreds of thousands of triangles; these are a few tens of thousands. Each
			// from where a cell of the grid it was reduced on is CoarseCell pixels of the trees' image. (What
			// is left of a reduced piece stands for more than itself or less: how much of it is there - its
			// cover - is the chance a spot of it is drawn.)
			const speck = fract( sin( dot( positionLocal, vec3( 12.9898, 78.233, 37.719 ) ) ).mul( 43758.5453 ) );
			const reduced = this._material( `${ meta.species } reduced`, albedo, leaf, normalWorldGeometry, inBlock( inTree ), sunInTree, through );
			reduced.opacityNode = step( speck, attribute( 'kind', 'vec4' ).y );
			reduced.alphaTest = 0.5;
			const levels = ( meta.coarse ?? [] ).map( coarse => {

				const object = new THREE.Group();
				build( coarse.meshes, reduced, object, null );
				return { object, screenRadius: meta.radius * CoarseCell / coarse.cell, capacity: Math.min( trees.length, 256 ) };

			} ).filter( level => level.screenRadius > ImpostorRadius * 1.15 );
			// The light inside the tree, from one of the reduced trees (it is smooth: the tree as modelled would say no more).
			block.image.data.set( await this._lightInside( levels.length > 0 ? levels[ 0 ].object : tree, speck, middle, reach ) );
			block.needsUpdate = true;

			// The impostor, as SmartImposter's is: the tree pictured from all round the upper half of the sky -
			// its colour, which way its spots face and whether they are leaf, how much light reaches them, and
			// how far toward the viewer each spot stands - and, for each tree, a box about it: a pixel of the
			// box follows its ray through the picture taken from nearest where it looks from, to the spot of
			// the tree it meets. So the impostor has the tree's depth: it turns as the tree does when one walks
			// past, stands in front of and behind what the tree does, and is lit spot by spot as the tree is.
			const pictures = new OctahedralImpostorAtlas( { center: middle, radius: reach, frames: ImpostorSides, tileSize: ImpostorWidth, opacityNode: step( speck, attribute( 'kind', 'vec4' ).y ) } );
			const pictured = () => new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide } );
			const colours = pictured(), facings = pictured(), lights = pictured();
			const faced = normalWorldGeometry.normalize().mul( sign( dot( normalWorldGeometry, pictures.direction ) ) ).toVar();
			const folded = faced.div( abs( faced.x ).add( abs( faced.y ) ).add( abs( faced.z ) ) );
			const packed = select( folded.y.greaterThanEqual( 0 ), folded.xz, vec2( float( 1 ).sub( abs( folded.z ) ).mul( select( folded.x.greaterThanEqual( 0 ), 1, - 1 ) ), float( 1 ).sub( abs( folded.x ) ).mul( select( folded.z.greaterThanEqual( 0 ), 1, - 1 ) ) ) );
			colours.colorNode = vec4( albedo.max( 0 ).sqrt(), 1 );
			facings.colorNode = vec4( packed.mul( 0.5 ).add( 0.5 ), leaf, 1 );
			lights.colorNode = vec4( inBlock( positionWorld ).rgb, 1 );
			const opens = pictured();
			opens.colorNode = vec4( vec3( inBlock( positionWorld ).a ), 1 );   // (pictured standing at the middle of the world: a spot's place there is its place in the tree)
			const sitter = new THREE.Group();
			build( ( meta.coarse?.[ 0 ] ?? meta ).meshes, reduced, sitter, null );
			pictures.bake( this.renderer, sitter, { colour: colours, facing: facings, light: lights, open: opens } );

			const box = new THREE.Box3().setFromObject( tree );
			const sides = box.getSize( new THREE.Vector3() ), boxMiddle = box.getCenter( new THREE.Vector3() );
			const low = vec3( box.min.x, box.min.y, box.min.z ), high = vec3( box.max.x, box.max.y, box.max.z );
			const rows = [ varying( row( 0 ) ), varying( row( 1 ) ), varying( row( 2 ) ) ];
			const toTree = at => vec3( dot( rows[ 0 ], vec4( at, 1 ) ), dot( rows[ 1 ], vec4( at, 1 ) ), dot( rows[ 2 ], vec4( at, 1 ) ) );
			const eye = toTree( cameraPosition ).toVar(), entered = toTree( positionWorld ).toVar();
			const ray = normalize( entered.sub( eye ) ).toVar();
			const nearSides = low.sub( eye ).div( ray ), farSides = high.sub( eye ).div( ray );
			const firsts = min( nearSides, farSides ), lasts = max( nearSides, farSides );
			const inAt = max( max( max( firsts.x, firsts.y ), firsts.z ), 0 ).toVar(), outAt = min( min( lasts.x, lasts.y ), lasts.z ).toVar();
			const chance = offset => fract( fract( dot( screenCoordinate.xy.add( this._frame.mul( 5.588238 ) ).add( offset ), vec2( 0.06711056, 0.00583715 ) ) ).mul( 52.9829189 ) );
			const pixel = float( 2 ).div( abs( cameraProjectionMatrix.element( 1 ).y ).mul( screenSize.y ) );
			const fine = pictures.getLevel( inAt, pixel ).toVar();
			const met = pictures.march( eye, ray, inAt, outAt, vec2( chance( 0 ), chance( 37.7 ) ), fine ).toVar();
			const metWorld = cameraPosition.add( positionWorld.sub( cameraPosition ).mul( met.y.div( entered.sub( eye ).length().max( 1e-4 ) ) ) ).toVar();
			const shown = pictures.sample( 'colour', met.zw, fine ), turnedTo = pictures.sample( 'facing', met.zw, fine );
			const e = turnedTo.xy.mul( 2 ).sub( 1 );
			const upward = float( 1 ).sub( abs( e.x ) ).sub( abs( e.y ) );
			const unfolded = select( upward.greaterThanEqual( 0 ), vec3( e.x, upward, e.y ), vec3( float( 1 ).sub( abs( e.y ) ).mul( select( e.x.greaterThanEqual( 0 ), 1, - 1 ) ), upward, float( 1 ).sub( abs( e.x ) ).mul( select( e.y.greaterThanEqual( 0 ), 1, - 1 ) ) ) );
			const facingWorld = rows[ 0 ].xyz.mul( unfolded.x ).add( rows[ 1 ].xyz.mul( unfolded.y ) ).add( rows[ 2 ].xyz.mul( unfolded.z ) );
			const sunThere = normalize( vec3( dot( rows[ 0 ].xyz, this._toSun ), dot( rows[ 1 ].xyz, this._toSun ), dot( rows[ 2 ].xyz, this._toSun ) ) );
			const far = new THREE.MeshBasicNodeMaterial( { side: THREE.BackSide } );
			far.name = `${ meta.species } impostor`;
			far.fog = false;
			far.colorNode = vec4( this._light( shown.rgb.mul( shown.rgb ), step( 0.5, turnedTo.z ), facingWorld, vec4( pictures.sample( 'light', met.zw, fine ).rgb, pictures.sample( 'open', met.zw, fine ).r ), sunThere, through, metWorld ), 1 );
			far.opacityNode = select( inAt.lessThan( outAt ).and( met.x.greaterThan( 0.5 ) ), 1, 0 );
			far.alphaTest = 0.5;
			const clip = cameraProjectionMatrix.mul( cameraViewMatrix ).mul( vec4( metWorld, 1 ) );
			far.depthNode = clip.z.div( clip.w );
			const boxed = new THREE.Mesh( new THREE.BoxGeometry( sides.x, sides.y, sides.z ).translate( boxMiddle.x, boxMiddle.y, boxMiddle.z ), far );
			boxed.name = `${ kind } impostor`;
			const farLevel = new THREE.Group();
			farLevel.add( boxed );
			levels.push( { object: farLevel, screenRadius: ImpostorRadius, capacity: trees.length } );

			// (Room from the start for as many trees as each may have to draw: making room later takes a moment, which is felt as one walks.)
			const added = this.forest.addKind( tree, { levels, copyAttribute: true, capacity: Math.min( trees.length, 64 ) } );
			this._far.push( added.tiers[ added.tiers.length - 1 ].meshes );

			const matrices = trees.map( tree => new THREE.Matrix4().compose( new THREE.Vector3( ...tree.position ), turned.setFromAxisAngle( up, tree.turn ?? 0 ), new THREE.Vector3().setScalar( tree.scale ?? 1 ) ) );
			matrices.forEach( ( matrix, n ) => {

				// (the world -> the tree: three rows of four)
				const e = new THREE.Matrix4().copy( matrix ).invert().elements;
				places.image.data.set( [ e[ 0 ], e[ 4 ], e[ 8 ], e[ 12 ], e[ 1 ], e[ 5 ], e[ 9 ], e[ 13 ], e[ 2 ], e[ 6 ], e[ 10 ], e[ 14 ] ], n * 16 );

			} );
			places.needsUpdate = true;
			this.forest.setInstances( added, matrices,
				trees.map( tree => new THREE.Color().setRGB( ...( tree.tint ?? [ 1, 1, 1 ] ) ) ) );

		}

		this.scene.updateMatrixWorld( true );

		// The meshlets of every mesh are made now, while the page is loading: left to the first frame a
		// kind of tree comes near, making them holds that frame up - and the frames after it draw the tree
		// with nothing left out, until they are there.
		await this.renderer.drawingPipeline?.prepareAsync?.( this.scene, this._camera );

	}

	// How much light reaches the spots inside a tree: the tree is looked at from all round, how far off it
	// is seen kept for each side; a cell of the block round it is open to a side if nothing of the tree
	// is seen nearer than the cell from there. A cell holds the share of the sides it is open to (a), and
	// which way they lie, taken together (rgb, about a half) - enough to say how much of the sky above
	// reaches it, and whether the sun does.
	async _lightInside( tree, speck, middle, reach ) {

		const renderer = this.renderer;
		const seen = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide } );
		seen.colorNode = vec4( positionView.z.negate().div( 4 * reach ), positionWorld.y, 0, 1 );
		seen.opacityNode = step( speck, attribute( 'kind', 'vec4' ).y );
		seen.alphaTest = 0.5;
		seen.fog = false;
		seen.blending = THREE.NoBlending;

		const scene = new THREE.Scene();
		scene.add( tree );
		scene.overrideMaterial = seen;
		const target = new THREE.RenderTarget( LightView, LightView, { type: THREE.HalfFloatType, samples: 0 } );
		const eye = new THREE.OrthographicCamera( - reach, reach, reach, - reach, 0.01, 4 * reach );
		const before = renderer.getRenderTarget(), colour = renderer.getClearColor( new THREE.Color() ), alpha = renderer.getClearAlpha();
		renderer.setClearColor( 0xffffff, 1 );

		const sides = [];
		for ( let k = 0; k < LightSides; k ++ ) {

			// (spread evenly all round, above and below)
			const y = 1 - 2 * ( k + 0.5 ) / LightSides, flat = Math.sqrt( 1 - y * y ), round = k * 2.399963;
			const toward = new THREE.Vector3( flat * Math.cos( round ), y, flat * Math.sin( round ) );
			eye.position.copy( middle ).addScaledVector( toward, 2 * reach );
			eye.lookAt( middle );
			eye.updateMatrixWorld( true );
			renderer.setRenderTarget( target );
			renderer.render( scene, eye );
			const e = eye.matrixWorld.elements;
			sides.push( { toward, right: new THREE.Vector3( e[ 0 ], e[ 1 ], e[ 2 ] ), up: new THREE.Vector3( e[ 4 ], e[ 5 ], e[ 6 ] ), far: Float32Array.from( await renderer.readRenderTargetPixelsAsync( target, 0, 0, LightView, LightView ), THREE.DataUtils.fromHalfFloat ) } );

		}

		renderer.setRenderTarget( before );
		renderer.setClearColor( colour, alpha );
		scene.remove( tree );
		target.dispose();
		seen.dispose();

		// Which way up the pictures come back: told from the heights the tree was seen at, kept beside how far.
		let above = 0, below = 0, upper = 0, lower = 0;
		const first = sides[ Math.floor( LightSides / 2 ) ].far;
		for ( let n = 0; n < LightView * LightView; n ++ ) {

			if ( first[ n * 4 ] >= 1 ) continue;
			if ( n < LightView * LightView / 2 ) { above += first[ n * 4 + 1 ]; upper ++; } else { below += first[ n * 4 + 1 ]; lower ++; }

		}

		const topFirst = above / Math.max( upper, 1 ) > below / Math.max( lower, 1 );

		const cells = new Uint8Array( LightCells ** 3 * 4 ), spot = new THREE.Vector3(), way = new THREE.Vector3();
		const slack = 1.2 * ( 2 * reach / LightCells ) / ( 4 * reach );   // (a cell is not shut in by what is in it)
		for ( let k = 0; k < LightCells; k ++ ) for ( let j = 0; j < LightCells; j ++ ) for ( let i = 0; i < LightCells; i ++ ) {

			spot.set( ( i + 0.5 ) / LightCells * 2 - 1, ( j + 0.5 ) / LightCells * 2 - 1, ( k + 0.5 ) / LightCells * 2 - 1 ).multiplyScalar( reach );
			let open = 0;
			way.set( 0, 0, 0 );
			for ( const side of sides ) {

				const x = spot.dot( side.right ) / reach, y = spot.dot( side.up ) / reach;
				let free = 1;
				if ( Math.abs( x ) < 1 && Math.abs( y ) < 1 ) {

					const column = Math.min( LightView - 1, Math.floor( ( x * 0.5 + 0.5 ) * LightView ) );
					const line = Math.min( LightView - 1, Math.floor( ( topFirst ? 0.5 - y * 0.5 : y * 0.5 + 0.5 ) * LightView ) );
					const off = ( 2 * reach - spot.dot( side.toward ) ) / ( 4 * reach );
					if ( side.far[ ( line * LightView + column ) * 4 ] < off - slack ) free = 0;

				}

				open += free;
				way.addScaledVector( side.toward, free );

			}

			const at = ( ( k * LightCells + j ) * LightCells + i ) * 4;
			way.multiplyScalar( 3 / LightSides );
			cells[ at ] = Math.round( 255 * Math.min( Math.max( way.x / 3 + 0.5, 0 ), 1 ) );
			cells[ at + 1 ] = Math.round( 255 * Math.min( Math.max( way.y / 3 + 0.5, 0 ), 1 ) );
			cells[ at + 2 ] = Math.round( 255 * Math.min( Math.max( way.z / 3 + 0.5, 0 ), 1 ) );
			cells[ at + 3 ] = Math.round( 255 * open / LightSides );

		}

		return cells;

	}

	// The colours of a kind of tree: a corner is of a leaf or of bark, and takes its colour from that map.
	_colours( meta, data ) {

		const map = ( name, at ) => {

			let { width, height } = meta[ name ], from = meta.sections[ name ].offset;
			const mipmaps = [];
			for ( let level = 0; level < meta[ name ].levels; level ++ ) {

				const size = Math.ceil( width / 4 ) * Math.ceil( height / 4 ) * 16;
				mipmaps.push( { data: new Uint8Array( data, from, size ), width, height } );
				from += size;
				width = Math.max( width >> 1, 1 ); height = Math.max( height >> 1, 1 );

			}

			const made = new THREE.CompressedTexture( mipmaps, mipmaps[ 0 ].width, mipmaps[ 0 ].height, THREE.RGBA_BPTC_Format, THREE.UnsignedByteType );
			made.name = `${ meta.species } ${ at }`;
			made.colorSpace = THREE.SRGBColorSpace;
			made.wrapS = made.wrapT = THREE.RepeatWrapping;
			made.minFilter = THREE.LinearMipmapLinearFilter;
			made.magFilter = THREE.LinearFilter;
			made.anisotropy = 4;
			made.needsUpdate = true;
			return made;

		};

		const leaf = step( 0.5, attribute( 'kind', 'vec4' ).x );   // 1 for a leaf, 0 for bark
		const albedo = mix(
			texture( map( 'barkMap', 'bark' ), uv() ).rgb.mul( vec3( ...tinted( meta.barkTint ) ) ),
			texture( map( 'leafMap', 'leaf' ), uv() ).rgb.mul( vec3( ...tinted( meta.leafTint ) ) ).mul( meta.brightness ), leaf );
		return { albedo, leaf };

	}

	// A material lit as the scene is: of a colour, of whether it is leaf (1) or bark (0), and of the way a spot faces.
	// (And of how much light reaches the spot inside its tree - `inside`, as _lightInside has it - with the way to the sun as the tree has it; and of the colour a leaf lets through.)
	_light( albedo, leaf, facingWorld, inside, sunInTree, throughTint, where = positionWorld ) {

		const groundUv = where.xz.sub( this._lightMiddle ).mul( this._lightScale ).add( 0.5 );
		const sun = texture( this._sunOnGround, groundUv ).rgb;
		const sky = texture( this._skyOnGround, groundUv ).rgb;

		// Both sides of every piece are drawn: the side looked at is the one lit, as a blade of the lawn's
		// is. (Told from the camera, not from which way round the triangle comes out: three.js is handed
		// the scene's own clip space turned over, and that turns its triangles round with it.)
		const seenFrom = cameraPosition.sub( where );
		const normal = facingWorld.normalize().mul( dot( facingWorld, seenFrom ).sign() );

		// Whether the sun reaches the spot past the trees: their own shade, as the lawn reads it.
		const lifted = where.add( normal.mul( this._shadeLift ) ).add( this._toSun.mul( this._shadeTowardSun ) );
		const inShade = this._toShade.mul( vec4( lifted, 1 ) );
		const shadeUv = inShade.xy.mul( 0.5 ).add( 0.5 );
		const reaches = ( du, dv ) => step( inShade.z.sub( this._shadeSlack ), texture( this._shade.depthTexture, shadeUv.add( vec2( du, dv ).mul( 1 / ShadeSize ) ) ).r );
		const shaded = reaches( - 0.75, - 0.75 ).add( reaches( 0.75, - 0.75 ) ).add( reaches( - 0.75, 0.75 ) ).add( reaches( 0.75, 0.75 ) ).mul( 0.25 );

		// The light inside the tree: how much of all round a spot is open to, and of the sky above; and
		// whether the sun reaches it past the tree's own leaves - softly, where the map of the trees' shade
		// does not reach (it is drawn round the camera only), so that a far tree is dark on its far side
		// and inside as a near one is.
		const open = inside.a, way = inside.rgb.sub( 0.5 ).mul( 3 );
		const skyOpen = clamp( open.add( way.y.mul( 2 / 3 ) ), 0, 1 );
		const sunOpen = smoothstep( 0.2, 0.7, open.add( dot( way, sunInTree ) ) );
		const mapped = float( 1 ).sub( smoothstep( 0.8, 0.95, max( abs( inShade.x ), abs( inShade.y ) ) ) );
		const lit = mix( sunOpen, shaded, mapped );

		// The sun on the side seen; the sun through a leaf (as SmartImposter has it: most from behind);
		// a sheen on the leaves, looking toward the sun; and the sky, less of it the deeper in the tree.
		const facing = dot( normal, this._toSun );
		const toEye = normalize( seenFrom );
		const sheen = float( 1 ).sub( max( dot( toEye, normalize( this._toSun.add( toEye ) ) ), 0 ) ).pow( 5 ).mul( 0.96 ).add( 0.04 ).mul( 0.06 );
		const through = albedo.mul( throughTint ).mul( float( 1 ).sub( facing ).mul( 0.5 * ThroughShare ) ).mul( leaf );
		const sky_ = normal.y.mul( 0.25 ).add( 0.75 ).mul( 0.8 ).mul( mix( 0.45, 1, smoothstep( 0.1, 0.8, open ) ) ).mul( mix( 0.7, 1, skyOpen ) );
		const colour = albedo.mul( max( facing, 0 ) ).add( through ).add( sheen.mul( leaf ) ).mul( sun ).mul( lit )
			.add( albedo.mul( sky ).mul( sky_ ) );

		return colour;

	}

	// A material so lit. (Each tree's own tint - its instances' colour - is multiplied in by three.js.)
	_material( name, albedo, leaf, facingWorld, inside, sunInTree, throughTint ) {

		const material = new THREE.MeshBasicNodeMaterial();
		material.name = name;
		material.side = THREE.DoubleSide;
		material.colorNode = vec4( this._light( albedo, leaf, facingWorld, inside, sunInTree, throughTint ), 1 );
		material.fog = false;
		return material;

	}

	/**
	 * Draws the trees for the frame about to be drawn, and their shade if the sun has moved; and
	 * hands both to the scene. Call each frame, before the scene's own `drawFrame`.
	 *
	 * @param {Renderer} core - The scene's renderer (core/Renderer.js).
	 * @param {Camera} camera - The scene's camera.
	 */
	draw( core, camera ) {

		const renderer = this.renderer;
		const frame = core.frameView( camera );

		// The light: the way to the sun as the lawn has it (not yet, in the first frame), and the maps of the light on the ground.
		const held = core.lawnSun;
		const toSun = this._toSun.value;
		if ( held[ 0 ] !== 0 || held[ 1 ] !== 0 || held[ 2 ] !== 0 ) toSun.set( held[ 0 ], held[ 1 ], held[ 2 ] );

		const light = core.groundLight;
		if ( this._sunOnGround.sourceTexture !== light.sun ) {

			this._sunOnGround.sourceTexture = light.sun; this._sunOnGround.needsUpdate = true;
			this._skyOnGround.sourceTexture = light.sky; this._skyOnGround.needsUpdate = true;

		}

		this._lightMiddle.value.set( light.centre[ 0 ], light.centre[ 1 ] );
		this._lightScale.value = 1 / light.size;

		// The trees, as the scene's camera sees them this frame. (The scene's clip space has y pointing down; three.js's, up.)
		// (Twice the scene's size each way: the scene takes four of its pixels to one of its own, grass/shaders/over.frag.wgsl.)
		const width = 2 * frame.width, height = 2 * frame.height;
		if ( this._target === null || this._target.width !== width || this._target.height !== height ) {

			this._target?.dispose();
			this._target = new THREE.RenderTarget( width, height, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture( width, height ), samples: 0 } );
			this._target.texture.name = 'trees';
			this._handed = null;

		}

		const eye = this._camera;
		eye.matrixWorldInverse.fromArray( frame.view );
		eye.matrixWorld.copy( eye.matrixWorldInverse ).invert();
		eye.projectionMatrix.fromArray( frame.projection );
		const p = eye.projectionMatrix.elements;
		p[ 1 ] = - p[ 1 ]; p[ 5 ] = - p[ 5 ]; p[ 9 ] = - p[ 9 ]; p[ 13 ] = - p[ 13 ];
		eye.projectionMatrixInverse.copy( eye.projectionMatrix ).invert();

		// Which trees are near enough to be drawn as they are modelled: the others are their impostors.
		this.forest.update( eye, height );

		this._frame.value = ( this._frame.value + 1 ) % 64;

		// Their shade - the trees round the camera, as the sun sees them - when the sun has turned (the lawn's sun turns in steps) or the camera has gone some way.
		const far = Math.max( Math.abs( camera.position[ 0 ] - this._shadeMiddle.x ), Math.abs( camera.position[ 2 ] - this._shadeMiddle.z ) );
		if ( toSun.y > 0.02 && ( ! this._shadeDrawn || far > ShadeStep || this._shadeSun.distanceToSquared( toSun ) > 1e-10 ) ) this._drawShade( core, toSun, camera );

		// (In the first frame every kind is drawn once in each of its ways, so that none of them has its
		// shaders still to make the first time a tree comes near enough for it.)
		if ( this._warmed !== true ) {

			this.forest.warm( 0.5 );   // (and with room in three.js's buffers for half of what each way may come to draw: making room later holds a frame up)
			this._warmed = true;

		}

		const before = renderer.getRenderTarget();
		this.scene.overrideMaterial = null;
		renderer.setRenderTarget( this._target );
		renderer.render( this.scene, eye );
		renderer.setRenderTarget( before );

		// The scene lays them over itself: told once the images are there.
		const colour = renderer.backend.get( this._target.texture ).texture, depth = renderer.backend.get( this._target.depthTexture ).texture;
		if ( colour !== undefined && depth !== undefined && this._handed !== colour ) {

			core.setOver( colour, depth );
			this._handed = colour;

		}

	}

	_drawShade( core, toSun, camera ) {

		const renderer = this.renderer;
		const middle = this._shadeMiddle.set( Math.round( camera.position[ 0 ] / ShadeStep ) * ShadeStep, camera.position[ 1 ], Math.round( camera.position[ 2 ] / ShadeStep ) * ShadeStep ), reach = ShadeReach;
		const eye = this._shadeCamera;
		eye.left = - reach; eye.right = reach; eye.top = reach; eye.bottom = - reach;
		const back = ( reach + ShadeHigh ) / Math.max( toSun.y, 0.05 );   // (far enough back to hold whatever stands within the map, so high)
		eye.near = 0.1; eye.far = 2 * back;
		eye.position.copy( middle ).addScaledVector( toSun, back );
		eye.up.set( 0, Math.abs( toSun.y ) > 0.99 ? 0 : 1, Math.abs( toSun.y ) > 0.99 ? 1 : 0 );
		eye.lookAt( middle );
		eye.updateMatrixWorld( true );

		// (Drawn with the trees at a finer level of detail than a texel of the map asks for: a trunk coarser
		// in the map than it is in the picture would shade itself in bands.)
		const pipeline = renderer.drawingPipeline, threshold = pipeline?.lodThreshold;
		if ( threshold !== undefined ) pipeline.lodThreshold = 1.2;
		const before = renderer.getRenderTarget();
		this.scene.overrideMaterial = this._shadeMaterial;
		// (The trees nearest the camera are drawn here as their first reduced trees: as they are modelled they
		// are far more than a shade needs, and drawing them so from the sun's side held the frame up.)
		this.forest.update( this._camera, this._target.height, 1 );
		for ( const far of this._far ) far.visible = false;   // (only the trees drawn as they are modelled: an impostor's box would shade as a box)
		renderer.setRenderTarget( this._shade );
		renderer.render( this.scene, eye );
		renderer.setRenderTarget( before );
		this.scene.overrideMaterial = null;
		for ( const far of this._far ) far.visible = true;
		this.forest.update( this._camera, this._target.height, 0 );
		if ( threshold !== undefined ) pipeline.lodThreshold = threshold;

		// The world to the map's clip space, as three.js drew it - and with y turned over, for whoever
		// reads the map by it as an image (the lawn's shaders; the trees' own).
		const toMap = new THREE.Matrix4().multiplyMatrices( eye.projectionMatrix, eye.matrixWorldInverse );
		const e = toMap.elements;
		e[ 1 ] = - e[ 1 ]; e[ 5 ] = - e[ 5 ]; e[ 9 ] = - e[ 9 ]; e[ 13 ] = - e[ 13 ];
		this._toShade.value.copy( toMap );

		const texel = 2 * reach / ShadeSize;
		this._shadeLift.value = 1.5 * texel;
		this._shadeTowardSun.value = Math.max( 3 * texel, 0.3 );   // (past a trunk's own bark: a trunk is shaded on its far side by facing away, not by the map)
		this._shadeSlack.value = 2.5 * texel / ( eye.far - eye.near );

		const map = renderer.backend.get( this._shade.depthTexture ).texture;
		if ( map === undefined ) return;   // (not made yet: asked again next frame)

		core.setSolidShade( { map, toMap: Array.from( e ), size: ShadeSize, texel, reach: 0.95 * reach, middle: [ middle.x, middle.z ] } );
		this._shadeSun.copy( toSun );
		this._shadeDrawn = true;

	}

}
