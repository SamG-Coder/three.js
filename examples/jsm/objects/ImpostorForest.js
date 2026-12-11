import {
	Box3,
	BufferGeometry,
	Color,
	DoubleSide,
	Float32BufferAttribute,
	Group,
	InstancedBufferAttribute,
	InstancedMesh,
	Matrix4,
	Mesh,
	MeshBasicNodeMaterial,
	Sphere,
	Vector3
} from 'three/webgpu';

import { float } from 'three/tsl';

import { ImpostorAtlas } from '../utils/ImpostorAtlas.js';

const _matrix = /*@__PURE__*/ new Matrix4();
const _part = /*@__PURE__*/ new Matrix4();
const _eye = /*@__PURE__*/ new Vector3();
const _center = /*@__PURE__*/ new Vector3();
const _color = /*@__PURE__*/ new Color();

// the size of the triangles of the stand-ins, which are never seen

const STAND_IN_SIZE = 1e-4;

// the growth of the instanced meshes of a kind when more of its things are near than they hold

const NEAR_GROWTH = 1.5;

/**
 * Many copies of a few kinds of things which are each put together from many meshes, like trees made of branches:
 * the copies near the camera are drawn as their meshes, all others as impostors.
 *
 * A kind is an object: its meshes and the instances of its instanced meshes are the parts of one thing. The copies
 * of a kind are instances, each with a matrix and optionally a color. For every kind the forest keeps
 *
 * - one instanced mesh per mesh of the kind, which holds the parts of the copies near the camera only, so the number
 * of instances follows what is near and not the size of the forest,
 * - with a meshlet drawing pipeline, one instanced stand-in for all copies, which draws nothing itself and carries the
 * impostor of the kind in the pipeline: the pipeline selects per copy, on the GPU, the impostor once the copy is smaller on the
 * screen than {@link ImpostorAtlas#screenRadius}, and culls the copies out of view.
 *
 * The copies whose meshes are drawn are selected by {@link ImpostorForest#update} with the test of the pipeline, so
 * each copy is drawn as its meshes or as its impostor. The meshes of the copies are drawn by the pipeline too, with
 * its levels of detail and its culling.
 *
 * The levels of detail of the pipeline are selected per mesh, so a thing made of many small parts keeps the simplest
 * level of every part however small the whole is on the screen. A kind can have simpler objects for this, which
 * replace the object once a copy is smaller on the screen than their screen radius: the levels of the kind.
 *
 * ```js
 * renderer.drawingPipeline = new MeshletDrawingPipeline();
 *
 * const forest = new ImpostorForest( renderer.drawingPipeline );
 * const oak = forest.addKind( oakObject );
 * forest.setInstances( oak, matrices );
 * scene.add( forest );
 *
 * // each frame, before the scene is rendered
 * forest.update( camera, renderTargetHeight );
 * ```
 *
 * This class is experimental and its interface might change.
 *
 * @augments Group
 * @three_import import { ImpostorForest } from 'three/addons/objects/ImpostorForest.js';
 */
class ImpostorForest extends Group {

	/**
	 * Constructs a new forest.
	 *
	 * @param {?MeshletDrawingPipeline} [pipeline=null] - The meshlet drawing pipeline of the renderer, which draws the
	 * impostors. Without one all copies are drawn as their meshes: the last level of a kind is drawn however small a
	 * copy is, and can be an impostor of its own, for example a box marching an `OctahedralImpostorAtlas`.
	 */
	constructor( pipeline = null ) {

		super();

		this.type = 'ImpostorForest';

		/**
		 * This flag can be used for type testing.
		 *
		 * @type {boolean}
		 * @readonly
		 * @default true
		 */
		this.isImpostorForest = true;

		/**
		 * The meshlet drawing pipeline which draws the impostors.
		 *
		 * @type {?MeshletDrawingPipeline}
		 */
		this.pipeline = pipeline;

		/**
		 * The kinds of the forest, see {@link ImpostorForest#addKind}.
		 *
		 * @type {Array<Object>}
		 * @readonly
		 */
		this.kinds = [];

		/**
		 * The distance in world units the camera moves before the near copies are selected again. The meshes of a copy
		 * are drawn up to this distance beyond the distance its impostor takes over at.
		 *
		 * @type {number}
		 * @default 4
		 */
		this.step = 4;

		/**
		 * The stand-ins of the kinds, which carry the impostors. Hide them in renders which should not draw impostors.
		 *
		 * @type {Group}
		 * @readonly
		 */
		this.standIns = new Group();
		this.standIns.name = 'stand-ins';
		this.add( this.standIns );

		/**
		 * The number of copies drawn as their meshes, updated by {@link ImpostorForest#update}.
		 *
		 * @type {number}
		 * @readonly
		 */
		this.nearCount = 0;

		/**
		 * Incremented when the copies drawn as their meshes change.
		 *
		 * @type {number}
		 * @readonly
		 */
		this.version = 0;

		this._eye = new Vector3( Infinity, Infinity, Infinity );
		this._scale = 0;
		this._firstLevel = 0;
		this._needsSelection = true;

	}

	/**
	 * Adds a kind of thing: the meshes of the object, and each instance of its instanced meshes, are its parts.
	 *
	 * @param {Object3D} object - The object. Its geometries and materials are shared with the forest.
	 * @param {Object} [parameters] - The parameters.
	 * @param {?ImpostorAtlas} [parameters.atlas=null] - The impostor atlas of the kind. By default one is created.
	 * @param {?Object3D} [parameters.bakeObject=null] - The object baked into the atlas which is created, for example the
	 * same meshes with materials meant for the bake. By default the parts of the object.
	 * @param {number} [parameters.capacity=16] - The number of copies whose meshes can be drawn at first, it grows on demand.
	 * @param {Array<{object:Object3D,screenRadius:number,capacity:?number}>} [parameters.levels=[]] - Simpler objects of the kind: a level
	 * is drawn in place of the object, or of the level before it, once the bounding sphere of a copy is smaller on the
	 * screen than its screen radius in pixels. The screen radii decrease, and are larger than the one of the impostor.
	 * A level can have a capacity of its own: growing one later creates its instanced meshes again, which takes a moment.
	 * @param {boolean} [parameters.copyAttribute=false] - Whether the geometries of the object and of the levels get the
	 * instanced attribute `copy`, the index of the copy each part belongs to: their materials can read data of the copies
	 * with it, for example the position in the space of the copy from a texture of the inverse matrices. The geometries
	 * must not be shared with other meshes then.
	 * @return {Object} The kind: `atlas`, `boundingSphere` and `count`.
	 */
	addKind( object, { atlas = null, bakeObject = null, capacity = 16, levels = [], copyAttribute = false } = {} ) {

		// the parts of the kind: per mesh, the matrices of its parts in the space of the object

		const sources = getSources( object );

		// the impostor of the kind, where a pipeline draws impostors

		if ( atlas === null && this.pipeline !== null ) {

			if ( bakeObject === null ) bakeObject = createBakeObject( sources );

			atlas = new ImpostorAtlas( bakeObject );

		}

		const boundingSphere = atlas !== null ? atlas.boundingSphere.clone() : new Box3().setFromObject( createBakeObject( sources ) ).getBoundingSphere( new Sphere() );

		// the object and the levels of the kind: each is drawn down to the screen radius of the next one

		const tiers = [ object, ...levels.map( ( level ) => level.object ) ].map( ( tierObject, i ) => ( {
			sources: i === 0 ? sources : getSources( tierObject ),
			screenRadius: i < levels.length ? levels[ i ].screenRadius : 0,
			capacity: Math.max( 1, i === 0 ? capacity : ( levels[ i - 1 ].capacity ?? capacity ) ),
			copyAttribute,
			meshes: new Group(),
			near: []
		} ) );

		const kind = {
			atlas,
			boundingSphere,
			count: 0,
			tiers,
			standIn: null,
			matrices: null,
			colors: null,
			centers: null,
			radii: null
		};

		for ( const tier of tiers ) {

			tier.meshes.name = 'near';
			this.add( tier.meshes );
			this._createNearMeshes( tier );

		}

		this.kinds.push( kind );

		return kind;

	}

	/**
	 * Sets the copies of a kind.
	 *
	 * @param {Object} kind - The kind, see {@link ImpostorForest#addKind}.
	 * @param {Array<Matrix4>} matrices - The matrix of each copy.
	 * @param {?Array<Color>} [colors=null] - The color of each copy, multiplied with the color of its materials.
	 */
	setInstances( kind, matrices, colors = null ) {

		kind.matrices = matrices;
		kind.colors = colors;
		kind.count = matrices.length;

		// the bounding sphere of each copy in the world, as the meshlet drawing pipeline measures it

		kind.centers = new Float32Array( kind.count * 3 );
		kind.radii = new Float32Array( kind.count );

		for ( let i = 0; i < kind.count; i ++ ) {

			_center.copy( kind.boundingSphere.center ).applyMatrix4( matrices[ i ] ).toArray( kind.centers, i * 3 );
			kind.radii[ i ] = kind.boundingSphere.radius * matrices[ i ].getMaxScaleOnAxis();

		}

		// the stand-in of the copies

		if ( kind.standIn !== null ) {

			if ( this.pipeline !== null ) this.pipeline.setImpostor( kind.standIn, null );

			this.standIns.remove( kind.standIn );
			kind.standIn.dispose();
			kind.standIn = null;

		}

		if ( this.pipeline !== null && kind.atlas !== null && kind.count > 0 ) {

			const standIn = new InstancedMesh( createStandInGeometry( kind.boundingSphere ), createStandInMaterial(), kind.count );
			standIn.name = 'stand-in';
			standIn.frustumCulled = false;

			for ( let i = 0; i < kind.count; i ++ ) {

				standIn.setMatrixAt( i, matrices[ i ] );

				if ( colors !== null ) standIn.setColorAt( i, colors[ i ] );

			}

			this.pipeline.setImpostor( standIn, kind.atlas );

			this.standIns.add( standIn );
			kind.standIn = standIn;

		}

		this._needsSelection = true;

	}

	/**
	 * Selects the copies drawn as their meshes: the ones the meshlet drawing pipeline does not draw as impostors. Call
	 * it before the forest is rendered, the selection is kept until the camera has moved by {@link ImpostorForest#step}.
	 *
	 * @param {Camera} camera - The camera the forest is rendered with.
	 * @param {number} height - The height of the render target in pixels.
	 * @param {number} [firstLevel=0] - The first level which is drawn: `1` draws the copies which would be drawn as the
	 * object as its first level, for example in a shadow pass, where the object is more than is seen. The last level of
	 * a kind is not drawn in place of the others.
	 * @return {boolean} Whether the selection changed.
	 */
	update( camera, height, firstLevel = 0 ) {

		// the scale of the radius of a bounding sphere on the screen, like the meshlet drawing pipeline

		const scale = Math.abs( camera.projectionMatrix.elements[ 5 ] ) * height / 2;

		_eye.setFromMatrixPosition( camera.matrixWorld );

		if ( this._needsSelection === false && firstLevel === this._firstLevel && scale === this._scale && _eye.distanceToSquared( this._eye ) < this.step * this.step ) return false;

		this._eye.copy( _eye );
		this._scale = scale;
		this._firstLevel = firstLevel;
		this._needsSelection = false;

		let changed = false;
		let nearCount = 0;

		for ( const kind of this.kinds ) {

			const tiers = kind.tiers;
			const selected = tiers.map( () => [] );

			if ( kind.count > 0 ) {

				const { centers, radii } = kind;
				const screenRadius = this.pipeline !== null && kind.atlas !== null ? kind.atlas.screenRadius : 0;

				for ( let i = 0; i < kind.count; i ++ ) {

					const x = centers[ i * 3 ] - _eye.x, y = centers[ i * 3 + 1 ] - _eye.y, z = centers[ i * 3 + 2 ] - _eye.z;
					const distance = Math.sqrt( x * x + y * y + z * z );

					// the impostor takes over once the bounding sphere is smaller on the screen than its screen radius

					if ( screenRadius > 0 && distance > radii[ i ] * scale / screenRadius + this.step ) continue;

					// the object, or the first level the copy is large enough for

					const radius = radii[ i ] * scale / Math.max( distance, 1e-6 );

					let t = Math.max( 0, Math.min( firstLevel, tiers.length - 2 ) );

					while ( t < tiers.length - 1 && radius < tiers[ t ].screenRadius ) t ++;

					selected[ t ].push( i );

				}

			}

			for ( let t = 0; t < tiers.length; t ++ ) {

				const tier = tiers[ t ], near = selected[ t ];

				nearCount += near.length;

				if ( near.length === tier.near.length && near.every( ( value, i ) => value === tier.near[ i ] ) ) continue;

				changed = true;

				if ( near.length > tier.capacity ) {

					tier.capacity = Math.ceil( near.length * NEAR_GROWTH );
					this._createNearMeshes( tier );

				}

				tier.near = near;

				for ( const source of tier.sources ) {

					const mesh = source.mesh;
					const array = mesh.instanceMatrix.array;
					const parts = source.matrices;
					const copies = tier.copyAttribute === true ? source.geometry.attributes.copy : null;

					let at = 0;

					for ( const i of near ) {

						const matrix = kind.matrices[ i ];

						if ( kind.colors !== null ) _color.copy( kind.colors[ i ] );

						for ( let p = 0; p < parts.length; p ++ ) {

							_matrix.multiplyMatrices( matrix, parts[ p ] ).toArray( array, at * 16 );

							if ( kind.colors !== null ) mesh.setColorAt( at, _color );

							if ( copies !== null ) copies.array[ at ] = i;

							at ++;

						}

					}

					mesh.count = at;
					mesh.visible = at > 0;
					mesh.instanceMatrix.needsUpdate = true;

					if ( copies !== null ) copies.needsUpdate = true;

					if ( mesh.instanceColor !== null ) mesh.instanceColor.needsUpdate = true;

				}

			}

		}

		this.nearCount = nearCount;

		if ( changed ) this.version ++;

		return changed;

	}

	/**
	 * Draws the first copy of every kind as its object and as each of its levels in the next render, whatever its
	 * size on the screen: the render compiles the materials of all of them, which would otherwise hold up the first
	 * frame a level is drawn in. Call it once before a first render, for example behind a loading screen; the next
	 * {@link ImpostorForest#update} selects the copies again.
	 *
	 * A meshlet drawing pipeline sizes its buffers by the instances it draws, and creates them again when there are
	 * more, which takes a moment too: `share` of the capacity of each level is drawn, so the buffers have room for as
	 * many from the start.
	 *
	 * @param {number} [share=0] - The share of the capacity of the object and of each level which is drawn, at least one copy.
	 */
	warm( share = 0 ) {

		for ( const kind of this.kinds ) {

			if ( kind.count === 0 ) continue;

			for ( const tier of kind.tiers ) {

				for ( const source of tier.sources ) {

					const mesh = source.mesh;

					const copies = Math.max( 1, Math.min( tier.capacity, Math.ceil( tier.capacity * share ) ) );

					let at = 0;

					for ( let c = 0; c < copies; c ++ ) {

						for ( let p = 0; p < source.matrices.length; p ++ ) {

							_matrix.multiplyMatrices( kind.matrices[ c % kind.count ], source.matrices[ p ] ).toArray( mesh.instanceMatrix.array, at * 16 );

							at ++;

						}

					}

					mesh.count = at;
					mesh.visible = true;
					mesh.instanceMatrix.needsUpdate = true;

				}

				tier.near = [ - 1 ];

			}

		}

		this._needsSelection = true;

	}

	/**
	 * Frees the GPU-related resources allocated by the forest: its instanced meshes and the impostors set to the
	 * pipeline. The geometries, the materials and the atlases of the kinds are not disposed.
	 */
	dispose() {

		for ( const kind of this.kinds ) {

			for ( const tier of kind.tiers ) {

				for ( const source of tier.sources ) {

					if ( source.mesh !== null ) source.mesh.dispose();

				}

			}

			if ( kind.standIn !== null ) {

				if ( this.pipeline !== null ) this.pipeline.setImpostor( kind.standIn, null );

				kind.standIn.geometry.dispose();
				kind.standIn.material.dispose();
				kind.standIn.dispose();

			}

		}

	}

	/**
	 * Creates the instanced meshes of the near copies of the object or of a level of a kind, with its capacity.
	 *
	 * @private
	 * @param {Object} tier - The object or the level of the tier.
	 */
	_createNearMeshes( tier ) {

		for ( const source of tier.sources ) {

			if ( source.mesh !== null ) {

				tier.meshes.remove( source.mesh );
				source.mesh.dispose();

			}

			const mesh = new InstancedMesh( source.geometry, source.material, tier.capacity * source.matrices.length );
			mesh.name = source.name;
			mesh.frustumCulled = false;
			mesh.count = 0;
			mesh.visible = false;

			// the colors of the copies: allocated up front, the attributes of an instanced mesh keep their size

			mesh.setColorAt( 0, _color.setRGB( 1, 1, 1 ) );
			mesh.instanceColor.array.fill( 1 );

			if ( tier.copyAttribute === true ) source.geometry.setAttribute( 'copy', new InstancedBufferAttribute( new Float32Array( tier.capacity * source.matrices.length ), 1 ) );

			tier.meshes.add( mesh );
			source.mesh = mesh;

		}

		tier.near = [];

	}

}

/**
 * Returns the parts of a kind as meshes, which have a bounding box and are baked one by one: instanced meshes are
 * baked as one instance.
 *
 * @private
 * @param {Array<Object>} sources - The parts of each mesh.
 * @return {Group} The meshes.
 */
function createBakeObject( sources ) {

	const object = new Group();

	for ( const source of sources ) {

		for ( const matrix of source.matrices ) {

			const mesh = new Mesh( source.geometry, source.material );
			mesh.matrixAutoUpdate = false;
			mesh.matrix.copy( matrix );
			object.add( mesh );

		}

	}

	object.updateMatrixWorld( true );

	return object;

}

/**
 * Returns the parts of an object: per mesh, the matrices of its parts in the space of the object. Each instance of
 * an instanced mesh is a part.
 *
 * @private
 * @param {Object3D} object - The object.
 * @return {Array<Object>} The parts of each mesh.
 */
function getSources( object ) {

	object.updateWorldMatrix( true, true );

	const inverse = new Matrix4().copy( object.matrixWorld ).invert();
	const sources = [];

	object.traverse( ( child ) => {

		if ( child.isMesh !== true ) return;

		const matrices = [];
		const local = new Matrix4().multiplyMatrices( inverse, child.matrixWorld );

		if ( child.isInstancedMesh === true ) {

			for ( let i = 0; i < child.count; i ++ ) {

				child.getMatrixAt( i, _part );
				matrices.push( new Matrix4().multiplyMatrices( local, _part ) );

			}

		} else {

			matrices.push( local );

		}

		if ( matrices.length > 0 ) sources.push( { geometry: child.geometry, material: child.material, matrices, name: child.name, mesh: null } );

	} );

	return sources;

}

/**
 * Returns the geometry of a stand-in: triangles too small to be seen at the ends of the bounding sphere, so the
 * meshlet drawing pipeline measures the bounds of the kind.
 *
 * @private
 * @param {Sphere} sphere - The bounding sphere of the kind.
 * @return {BufferGeometry} The geometry.
 */
function createStandInGeometry( sphere ) {

	const { center, radius } = sphere;
	const positions = [], normals = [], uvs = [];

	for ( let axis = 0; axis < 3; axis ++ ) {

		for ( const side of [ - 1, 1 ] ) {

			const point = [ center.x, center.y, center.z ];
			point[ axis ] += side * radius;

			for ( let corner = 0; corner < 3; corner ++ ) {

				const vertex = point.slice();

				if ( corner > 0 ) vertex[ ( axis + corner ) % 3 ] += STAND_IN_SIZE;

				positions.push( ...vertex );
				normals.push( axis === 0 ? side : 0, axis === 1 ? side : 0, axis === 2 ? side : 0 );
				uvs.push( 0, 0 );

			}

		}

	}

	const geometry = new BufferGeometry();
	geometry.setAttribute( 'position', new Float32BufferAttribute( positions, 3 ) );
	geometry.setAttribute( 'normal', new Float32BufferAttribute( normals, 3 ) );
	geometry.setAttribute( 'uv', new Float32BufferAttribute( uvs, 2 ) );
	geometry.computeBoundingSphere();
	geometry.computeBoundingBox();

	return geometry;

}

/**
 * Returns the material of a stand-in, which draws nothing.
 *
 * @private
 * @return {MeshBasicNodeMaterial} The material.
 */
function createStandInMaterial() {

	const material = new MeshBasicNodeMaterial();
	material.side = DoubleSide;
	material.opacityNode = float( 0 );
	material.alphaTest = 0.5;

	return material;

}

export { ImpostorForest };
