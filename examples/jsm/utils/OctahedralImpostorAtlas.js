import {
	DoubleSide,
	LinearFilter,
	LinearMipmapLinearFilter,
	MeshBasicNodeMaterial,
	NoBlending,
	NoColorSpace,
	OrthographicCamera,
	RenderTarget,
	Scene,
	UnsignedByteType,
	Vector3,
	Vector4,
	Color
} from 'three/webgpu';

import {
	Break, Continue, Fn, If, Loop, abs, bool, ceil, clamp, cross, dot, exp2, float, floor, int, max, min, normalize, positionWorld, select, texture, uniform, vec2, vec3, vec4
} from 'three/tsl';

const _direction = /*@__PURE__*/ new Vector3();
const _right = /*@__PURE__*/ new Vector3();
const _up = /*@__PURE__*/ new Vector3();
const _viewport = /*@__PURE__*/ new Vector4();
const _clearColor = /*@__PURE__*/ new Color();

// the thickness of the surface of the views in units of the radius: a ray is inside the object within the shell
// behind the baked height

const SHELL = 0.12;

/**
 * The views of an object from the directions of the upper hemisphere, baked into atlases and marched by rays: an
 * impostor with parallax and a depth of its own, which crosses other geometry like the object does.
 *
 * The views are orthographic, from the vertices of a grid over the hemisphere in a hemi-octahedral mapping,
 * `frames` x `frames` of them. The `depth` atlas holds the height of the surface along the view direction ( `r` ) and
 * the coverage ( `g` ); other atlases are baked through materials given to {@link OctahedralImpostorAtlas#bake}, for
 * example a color and a normal.
 *
 * A ray in the space of the object is marched through one view by {@link OctahedralImpostorAtlas#march}: the view
 * nearest to the ray is picked by chance among the three around it, weighted by their distance, so the views blend over
 * the pixels and the frames of temporal antialiasing instead of popping.
 *
 * ```js
 * const atlas = new OctahedralImpostorAtlas( { center, radius } );
 * atlas.bake( renderer, tree, { color: colorMaterial } );
 *
 * const hit = atlas.march( origin, direction, near, far, noise ); // nodes, in the space of the object
 * const color = atlas.sample( 'color', hit.zw );
 * ```
 *
 * The technique is the one of SmartImposter ( https://github.com/SamG-Coder/SmartImposter-WebGPU ).
 *
 * This class is experimental and its interface might change.
 *
 * @three_import import { OctahedralImpostorAtlas } from 'three/addons/utils/OctahedralImpostorAtlas.js';
 */
class OctahedralImpostorAtlas {

	/**
	 * Constructs a new atlas.
	 *
	 * @param {Object} parameters - The parameters.
	 * @param {Vector3} parameters.center - The center of the views in the space of the object.
	 * @param {number} parameters.radius - The radius around the center which holds the object: the half size of the views.
	 * @param {number} [parameters.frames=12] - The number of views along each side of the grid.
	 * @param {number} [parameters.tileSize=128] - The size of a view in texels.
	 * @param {?Node<float>} [parameters.opacityNode=null] - The opacity of the materials of the object, alpha-tested in the views.
	 */
	constructor( { center, radius, frames = 12, tileSize = 128, opacityNode = null } ) {

		this.isOctahedralImpostorAtlas = true;

		this.center = center.clone();
		this.radius = radius;
		this.frames = frames;
		this.tileSize = tileSize;
		this.opacityNode = opacityNode;

		/**
		 * The atlases by name, `depth` and the ones of the materials of the bake.
		 *
		 * @type {Object<string, Texture>}
		 * @readonly
		 */
		this.textures = {};

		this._targets = {};
		/**
		 * The direction of the view which is baked, from the object to the viewer: for the materials of a bake.
		 *
		 * @type {UniformNode<vec3>}
		 * @readonly
		 */
		this.direction = uniform( new Vector3() );

	}

	/**
	 * Returns the direction of a view, from the object to the viewer.
	 *
	 * @param {number} x - The column of the view.
	 * @param {number} y - The row of the view.
	 * @param {Vector3} target - The target vector.
	 * @return {Vector3} The direction.
	 */
	getDirection( x, y, target ) {

		const u = x / ( this.frames - 1 ) * 2 - 1, v = y / ( this.frames - 1 ) * 2 - 1;
		const px = ( u + v ) * 0.5, pz = ( u - v ) * 0.5;

		return target.set( px, 1 - Math.abs( px ) - Math.abs( pz ), pz ).normalize();

	}

	/**
	 * Bakes the views of an object. The `depth` atlas is baked by a material of the atlas, the other atlases by the
	 * given materials, which replace the materials of the object: their color and alpha are written as they are.
	 *
	 * @param {WebGPURenderer} renderer - The renderer, initialized.
	 * @param {Object3D} object - The object, at the origin of its space. It must not be in a scene.
	 * @param {Object<string, Material>} [materials={}] - The materials of the other atlases by name.
	 * @return {OctahedralImpostorAtlas} A reference to this atlas.
	 */
	bake( renderer, object, materials = {} ) {

		const { frames, tileSize, radius, center } = this;
		const size = frames * tileSize;

		// the height of the surface toward the viewer in units of the radius, and the coverage

		const depthMaterial = new MeshBasicNodeMaterial( { side: DoubleSide } );
		const directionUniform = this.direction;

		depthMaterial.colorNode = vec4( dot( positionWorld.sub( vec3( center.x, center.y, center.z ) ), directionUniform ).div( radius ).mul( 0.5 ).add( 0.5 ), 1, 0, 1 );

		const passes = { depth: depthMaterial, ...materials };

		const scene = new Scene();
		scene.add( object );

		const camera = new OrthographicCamera( - radius, radius, radius, - radius, 0.01, 4 * radius );
		camera.matrixAutoUpdate = false;
		camera.matrixWorldAutoUpdate = false;

		const previousTarget = renderer.getRenderTarget();
		const previousAutoClear = renderer.autoClear;
		const previousAlpha = renderer.getClearAlpha();
		renderer.getClearColor( _clearColor );

		for ( const name in passes ) {

			const material = passes[ name ];

			material.blending = NoBlending;
			material.fog = false;

			if ( this.opacityNode !== null ) {

				material.opacityNode = this.opacityNode;
				material.alphaTest = 0.5;

			}

			if ( this._targets[ name ] !== undefined ) this._targets[ name ].dispose();

			const target = new RenderTarget( size, size, { type: UnsignedByteType, samples: 0, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, colorSpace: NoColorSpace } );
			target.texture.name = 'OctahedralImpostorAtlas.' + name;
			target.scissorTest = true;

			this._targets[ name ] = target;
			this.textures[ name ] = target.texture;

			scene.overrideMaterial = material;

			renderer.setClearColor( 0x000000, 0 );
			renderer.autoClear = false;
			renderer.setRenderTarget( target );
			target.viewport.set( 0, 0, size, size );
			target.scissor.set( 0, 0, size, size );
			renderer.clear();

			for ( let y = 0; y < frames; y ++ ) {

				for ( let x = 0; x < frames; x ++ ) {

					this.getDirection( x, y, _direction );
					getBasis( _direction, _right, _up );

					camera.matrixWorld.makeBasis( _right, _up, _direction );
					camera.matrixWorld.setPosition( center.x + _direction.x * 2 * radius, center.y + _direction.y * 2 * radius, center.z + _direction.z * 2 * radius );
					camera.matrixWorldInverse.copy( camera.matrixWorld ).invert();

					directionUniform.value.copy( _direction );

					_viewport.set( x * tileSize, y * tileSize, tileSize, tileSize );
					target.viewport.copy( _viewport );
					target.scissor.copy( _viewport );

					renderer.setRenderTarget( target );
					renderer.render( scene, camera );

				}

			}

		}

		scene.remove( object );

		renderer.setRenderTarget( previousTarget );
		renderer.autoClear = previousAutoClear;
		renderer.setClearColor( _clearColor, previousAlpha );

		depthMaterial.dispose();

		return this;

	}

	/**
	 * Returns the coordinates in the atlases of a point of a view.
	 *
	 * @param {Node<vec2>} cell - The column and the row of the view.
	 * @param {Node<vec2>} uv - The point in the view.
	 * @param {Node<float>} level - The mip level which is sampled, the views are padded by its texels.
	 * @return {Node<vec2>} The coordinates.
	 */
	getUV( cell, uv, level ) {

		const pad = exp2( level ).mul( 0.5 / this.tileSize );
		const inside = clamp( uv, pad, float( 1 ).sub( pad ) );

		// the rows of the views, and the rows of their texels, are counted from the top of the atlases

		return vec2( cell.x.add( inside.x ), cell.y.add( float( 1 ).sub( inside.y ) ) ).div( this.frames );

	}

	/**
	 * Returns the value of an atlas.
	 *
	 * @param {string} name - The name of the atlas.
	 * @param {Node<vec2>} uv - The coordinates in the atlases, see {@link OctahedralImpostorAtlas#march}.
	 * @param {Node<float>} [level=0] - The mip level.
	 * @return {Node<vec4>} The value.
	 */
	sample( name, uv, level = float( 0 ) ) {

		// the texels are averaged with the empty ones around the object in the coarser levels: the coverage of the level
		// is in the alpha of the atlases of the materials, which write an alpha of one

		const value = texture( this.textures[ name ], uv, level );

		if ( name === 'depth' ) return value;

		return vec4( value.rgb.div( value.a.max( 1e-3 ) ), value.a );

	}

	/**
	 * Returns the mip level of the atlases at which a texel is a pixel.
	 *
	 * @param {Node<float>} distance - The distance in the space of the object.
	 * @param {Node<float>} pixelAngle - The size of a pixel at the distance of one, in the space of the object.
	 * @return {Node<float>} The mip level.
	 */
	getLevel( distance, pixelAngle ) {

		const texel = 2 * this.radius / this.tileSize;
		const levels = Math.floor( Math.log2( this.tileSize ) ) - 2;

		return clamp( distance.mul( pixelAngle ).div( texel ).max( 1e-6 ).log2().sub( 0.75 ), 0, levels );

	}

	/**
	 * Marches a ray through the view nearest to it and returns the hit.
	 *
	 * @param {Node<vec3>} origin - The origin of the ray in the space of the object.
	 * @param {Node<vec3>} direction - The direction of the ray in the space of the object.
	 * @param {Node<float>} near - The distance along the ray at which the march starts.
	 * @param {Node<float>} far - The distance along the ray at which the march ends.
	 * @param {Node<vec2>} noise - Two random numbers in `[ 0, 1 ]` per pixel and frame: the choice of the view and the coverage threshold.
	 * @param {Node<float>} [level=0] - The mip level of the atlases, see {@link OctahedralImpostorAtlas#getLevel}.
	 * @return {Node<vec4>} `x` is `1` if the ray hits, `y` the distance of the hit along the ray, `zw` its coordinates in the atlases.
	 */
	march( origin, direction, near, far, noise, level = float( 0 ) ) {

		const { frames, radius, center } = this;
		const depthMap = this.textures.depth;
		const scope = this;

		const marchLevel = floor( level.add( 0.5 ) );

		const solid = ( cell, s ) => {

			const texel = texture( depthMap, scope.getUV( cell, s.xy, marchLevel ), marchLevel );
			// the heights are averaged with the empty texels around the object, by the filter and in the coarser levels:
			// an empty texel is zero in both channels, so the height over the coverage is the height of the covered part

			const height = texel.r.div( texel.g.max( 1e-3 ) ).mul( 2 ).sub( 1 );
			const inFrame = s.x.greaterThanEqual( 0 ).and( s.x.lessThanEqual( 1 ) ).and( s.y.greaterThanEqual( 0 ) ).and( s.y.lessThanEqual( 1 ) );

			return inFrame.and( texel.g.greaterThan( 0.02 ) ).and( s.z.lessThanEqual( height ) ).and( s.z.greaterThanEqual( height.sub( SHELL ) ) );

		};

		return Fn( () => {

			// the view: one of the three around the direction to the viewer, by chance

			const toViewer = direction.negate().toVar();
			toViewer.y.assign( max( toViewer.y, 0 ) );
			toViewer.divAssign( abs( toViewer.x ).add( toViewer.y ).add( abs( toViewer.z ) ) );

			const grid = vec2( toViewer.x.add( toViewer.z ), toViewer.x.sub( toViewer.z ) ).mul( 0.5 ).add( 0.5 ).mul( frames - 1 );
			const base = min( floor( grid ), vec2( frames - 2 ) ).toVar();
			const fraction = grid.sub( base ).toVar();
			const upper = fraction.x.add( fraction.y ).greaterThanEqual( 1 );
			const corner = select( upper, base.add( 1 ), base );
			const weights = select( upper, vec3( fraction.x.add( fraction.y ).sub( 1 ), float( 1 ).sub( fraction.y ), float( 1 ).sub( fraction.x ) ), vec3( float( 1 ).sub( fraction.x ).sub( fraction.y ), fraction.x, fraction.y ) ).toVar();
			weights.assign( weights.mul( weights ) );
			weights.assign( weights.mul( weights ) );
			weights.divAssign( weights.x.add( weights.y ).add( weights.z ) );

			const cell = select( noise.x.lessThan( weights.x ), corner, select( noise.x.lessThan( weights.x.add( weights.y ) ), base.add( vec2( 1, 0 ) ), base.add( vec2( 0, 1 ) ) ) ).toVar();

			// the ray in the view: across it and along its direction

			const point = cell.div( frames - 1 ).mul( 2 ).sub( 1 );
			const flat = vec2( point.x.add( point.y ), point.x.sub( point.y ) ).mul( 0.5 );
			const forward = normalize( vec3( flat.x, float( 1 ).sub( abs( flat.x ) ).sub( abs( flat.y ) ), flat.y ) ).toVar();
			const right = normalize( cross( select( abs( forward.y ).greaterThan( 0.999 ), vec3( 0, 0, - 1 ), vec3( 0, 1, 0 ) ), forward ) ).toVar();
			const up = cross( forward, right ).toVar();

			const start = origin.sub( vec3( center.x, center.y, center.z ) ).toVar();
			const A = vec3( dot( start, right ).mul( 0.5 / radius ).add( 0.5 ), dot( start, up ).mul( 0.5 / radius ).add( 0.5 ), dot( start, forward ).div( radius ) ).toVar();
			const B = vec3( dot( direction, right ).mul( 0.5 / radius ), dot( direction, up ).mul( 0.5 / radius ), dot( direction, forward ).div( radius ) ).toVar();

			const steps = int( clamp( ceil( abs( B.z ).mul( far.sub( near ) ).div( 0.8 * SHELL ) ), 6, 40 ) ).toVar();
			const dt = far.sub( near ).div( float( steps ) ).toVar();

			const result = vec4( 0 ).toVar();
			const previous = float( near ).toVar();
			const inside = bool( false ).toVar();

			Loop( { start: int( 0 ), end: steps, type: 'int', condition: '<=' }, ( { i } ) => {

				const t = near.add( dt.mul( float( i ) ) ).toVar();
				const isSolid = solid( cell, A.add( B.mul( t ) ) ).toVar();

				If( inside.or( i.equal( 0 ) ), () => {

					inside.assign( isSolid );
					previous.assign( t );
					Continue();

				} );

				If( isSolid, () => {

					// the surface between the last two steps

					const lo = float( previous ).toVar();
					const hi = float( t ).toVar();

					Loop( 6, () => {

						const middle = lo.add( hi ).mul( 0.5 ).toVar();

						If( solid( cell, A.add( B.mul( middle ) ) ), () => {

							hi.assign( middle );

						} ).Else( () => {

							lo.assign( middle );

						} );

					} );

					const surface = A.add( B.mul( hi ) ).toVar();
					const coverage = texture( depthMap, scope.getUV( cell, surface.xy, marchLevel ), marchLevel ).g;

					If( coverage.greaterThan( noise.y.mul( 0.94 ).add( 0.03 ) ), () => {

						result.assign( vec4( 1, hi, scope.getUV( cell, surface.xy, level ) ) );
						Break();

					} );

					inside.assign( true );

				} );

				previous.assign( t );

			} );

			return result;

		} )();

	}

	/**
	 * Frees the GPU-related resources allocated by the atlas.
	 */
	dispose() {

		for ( const name in this._targets ) this._targets[ name ].dispose();

		this._targets = {};
		this.textures = {};

	}

}

/**
 * Computes the camera of a view: its right and up vectors.
 *
 * @private
 * @param {Vector3} direction - The direction from the object to the viewer.
 * @param {Vector3} right - The target of the right vector.
 * @param {Vector3} up - The target of the up vector.
 */
function getBasis( direction, right, up ) {

	if ( Math.abs( direction.y ) > 0.999 ) right.set( 0, 0, - 1 ); else right.set( 0, 1, 0 );

	right.cross( direction ).normalize();
	up.crossVectors( direction, right );

}

export { OctahedralImpostorAtlas };
