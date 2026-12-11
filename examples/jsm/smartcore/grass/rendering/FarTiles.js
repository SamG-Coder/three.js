/**
 * The ground past where the lawn's blades are drawn every frame, drawn by the same passes, blade
 * by blade, into pictures that are kept (Rendering/FarTiles.cs; include/far_tiles.wgsl shows them).
 *
 * The ground there is cut into square tiles, each the larger the further it is from the camera,
 * so that every one takes up about as much of the view (MostPixelsAcross). Each is drawn from
 * where the camera is, into a picture of its own: the lawn's own blades on it, lit and shaded as
 * the lawn near is at the same size on the screen. The picture is compressed and kept in one
 * large image, the atlas, and shown warped to where the camera is now, until the camera sees its
 * tile from a way that is no longer nearly the same - further round than MostTurn, nearer or
 * further by MostNearer - or the sun has moved (MostSunMove); only then is it drawn again. So a
 * far tile is drawn seldom, the further off the seldomer, and a frame draws only a few: those in
 * view with no picture first, nearest first; then those whose pictures are furthest out of date;
 * then, with time to spare, those just out of view, ready for the camera turning.
 *
 * A picture never takes another's place at once: it fades in over FadeSeconds from what was shown
 * there before - its tile's last picture, or the picture of the larger tile it was cut from, or of
 * the smaller ones it was made from, or the ground shaded without any (include/ground.wgsl).
 * While a larger tile's picture is not drawn yet, the smaller ones it is made from stay.
 */

import { Frustum } from '../../engine/Frustum.js';
import { createLookAt, createPerspectiveOffCenter, multiply } from '../../engine/Numerics.js';
import { createComputePipeline, PushConstants, SceneTargets } from '../../engine/Gpu.js';
import { createBindGroupLayout, createShaderModule, loadShader } from '../../engine/Shaders.js';
import * as GrassField from './GrassField.js';

/** Distance (m) from which the ground is shown from the pictures: where the lawn drawn every frame ends. */
export const Start = GrassField.DrawDistance;

/** The side of the smallest tile (m); each size is twice the one before. */
export const Smallest = 1;

/** How many sizes of tile there are (include/far_tiles.wgsl, FAR_SIZES). */
export const Sizes = 8;

/** Cells along a side of each size's table of tiles (include/far_tiles.wgsl, FAR_TABLE). */
export const TableSide = 64;

/**
 * How far (m) the tiles reach, from the eye: as far as the camera sees anything drawn
 * (Camera.FarPlane), so that the ground shaded without pictures, which never quite matches them,
 * is seen only past where everything is drawn, and over a tile while its picture is not drawn
 * yet. Towards it they fade into that.
 */
export const Farthest = 2000;

/** A picture's texels: fitted to its tile, so seldom square. */
export const PictureWidth = 256, PictureHeight = 128;

/**
 * A tile is cut in four while it would take up more than this many of the screen's pixels across
 * (its side over its nearest distance, in pixels): so that a picture's texels are a little finer
 * than the screen's, at any field of view.
 */
const MostPixelsAcross = PictureWidth / 1.25;

/**
 * The most pictures the atlas holds (include/far_tiles.wgsl: farPictures): enough that the tiles
 * all round the camera, near and far, and those of places it has just come from, are kept, and
 * turning round or going back draws few again. Compressed, 4096 take 128 MB, and their depths
 * 256 MB; half as many if the GPU cannot keep them compressed, and fewer if its images cannot be so large.
 */
export const MostPictures = 4096;

/**
 * How many the atlas holds here unless told otherwise: half of that. What is kept is what was last
 * in view, the tiles all round the camera at a standstill being some 800; with fewer kept, turning
 * right round or going back draws more of them again. (Compressed, 2048 take 67 MB and their depths 134 MB.)
 */
export const DefaultPictures = 2048;

/** Pictures side by side in the atlas: rows of them below (each picture 256 x 128 texels). */
const MostColumns = 32;

/** The most pictures drawn in one frame. */
export const MostPerFrame = 24;

/**
 * A picture is drawn again once the camera sees its tile from further round than this (radians):
 * the blades in it stand where the ground behind them is (the picture is put on the ground), and
 * seen from a little to one side they would stand a little to one side of that.
 */
const MostTurn = 2 * Math.PI / 180;

/** ... or once it is this many times nearer or further than it was (its texels are then too coarse, or too fine). */
const MostNearer = 1.25;

/** ... or once the sun has moved this far (radians). */
const MostSunMove = 1 * Math.PI / 180;

/**
 * ... or this far where the pictures are drawn under a light of their own and lit as they are shown
 * (`relit`): what is left to go out of date as the sun moves is which way the shadows fall, and
 * far off that shows much later than the light itself changing does. (Not in the original.)
 */
const MostSunMoveRelit = 2.5 * Math.PI / 180;

/** How long a picture takes to fade in over what was shown there before (s). */
export const FadeSeconds = 0.4;

/**
 * About how many blades a frame draws into pictures (GrassLayer's farInstances): a couple of
 * milliseconds; and while tiles in view have no picture at all, more.
 */
/**
 * (Not in the original.) A tile is cut in four as the camera nears it, and its four parts have no
 * pictures then: they came in late, one by one, and making them all at once held the frame up. So
 * the parts' pictures are made ahead, from when the camera is within this many times the distance
 * the tile is cut at - with what time the frame has to spare - and are there when it is cut.
 */
const AheadOfCut = 1.2;

const Budget = 1_500_000;
const FillBudget = 3_000_000;

/** The tallest anything grows on a far tile (m): GrassField's on land, with a little over. */
export const TallestPlants = 0.6;

/** How far in front of a tile (m), for every metre the eye is above it, its plants are looked through to its ground: those in front stand in front of it. */
const SeenThrough = 0.3;

/**
 * The angle of a pixel (radians) the lawn's levels of detail were made for: a 70 degree view 1125
 * pixels high. Where a pixel covers less (a narrower view, more pixels), a picture is drawn in as
 * much detail as the lawn near is drawn where its pixels are as fine (detailScale).
 */
export const ReferencePixel = 1.2451e-3;

/** Samples per pixel a picture is drawn with: no more than four - its texels are already finer than the screen's pixels. */
export function samplesFor( scene ) {

	return Math.min( scene, 4 );

}

/** The far tiles' shadow map's side (texels): it covers one tile at a time. */
export const ShadowMapSize = 2048;

/**
 * The share of its distance a tile counts as at, for the detail it is drawn in - how thinned out
 * its blades are, and how they are lit and shaded - with pixels of this angle: a picture is drawn
 * as the lawn near would be drawn where it looks as far.
 */
export function detailScale( pixel ) {

	return detailOverride ?? Math.min( Math.max( pixel / ReferencePixel, 0.05 ), 4 );

}

let detailOverride = null;

/**
 * Sets the share instead (the original's SMARTCORE_FAR_DETAIL): a small one, say 0.08, draws the
 * far tiles in nearly full detail - a reference to measure them against. Slow to fill. Null: as usual.
 */
export function setDetailOverride( share ) {

	detailOverride = share;

}

// ---- The GPU's side: mirrors include/far_tiles.wgsl ----

// A picture, as the GPU is told of it: viewProjection (16 numbers), place (4), size, x, z, spare
// (whole numbers), from (4 whole numbers), fade (4), eye (4: xyz = where it was drawn from, w = its
// near distance along its view (m)), forward (4: xyz = the way it looked, w = its far distance).
const PictureBytes = 160;
const TableInts = Sizes * TableSide * TableSide;

// ---- The tiles and their pictures ----

/**
 * How many metres across from the camera the lawn is listed a block of tiles at a time, for each
 * tile of lawn along the block's side: the land round the camera is known in squares whose samples
 * lie further apart the further out they reach - at d metres, about d / 128 apart - so a block no
 * wider than that loses nothing of it (GrassField.collectFarTile).
 */
const AcrossPerSpan = 51.2;

/** The widest block of tiles of lawn listed as one (a power of two). */
const MostSpan = 32;

const Offset = 1 << 23;

/** A tile: its size, and where it is in whole tiles of that size. */
class Key {

	constructor( size, x, z ) {

		this.size = size;
		this.x = x;
		this.z = z;

		/** One number that tells it from every other. */
		this.id = size + 8 * ( ( x + Offset ) + ( z + Offset ) * 2 * Offset );

	}

	get side() {

		return Smallest * ( 1 << this.size );

	}

	get parent() {

		return new Key( this.size + 1, this.x >> 1, this.z >> 1 );

	}

	/** One of the four it is cut into: 0 to 3, x first. */
	child( n ) {

		return new Key( this.size - 1, 2 * this.x + ( n & 1 ), 2 * this.z + ( n >> 1 ) );

	}

}

const NotKnown = { low: 0, high: 0, known: false };
const Level = { low: 0, high: 0, known: true };

const tileGround = { height: 0, slopeX: 0, slopeZ: 0, cover: new Uint32Array( 4 ), bare: false };

function angle( a, b ) {

	const lengths = Math.hypot( a[ 0 ], a[ 1 ], a[ 2 ] ) * Math.hypot( b[ 0 ], b[ 1 ], b[ 2 ] );
	return lengths > 1e-9 ? Math.acos( Math.min( Math.max( ( a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ] ) / lengths, - 1 ), 1 ) ) : 0;

}

function roundUpToPowerOf2( value ) {

	let power = 1;
	while ( power < value ) power *= 2;
	return power;

}

/**
 * The camera a tile's picture is drawn with: from the eye, its view fitted round the tile. One
 * picture to draw this frame: its tile; the camera it is drawn with - where from, which way, how
 * far off its middle and how wide and high its view is (as tangents: `frustum` x, y half the width
 * and height, z, w the middle, to the right and up), its near and far distance along its view (m);
 * the stretch of ground whose plants it can see; and `span`, the tiles of lawn along a side of
 * each entry its lawn is listed in (GrassField.collectFarTile). Null if the tile cannot be drawn from there.
 */
function makeJob( key, ground, eye ) {

	const side = key.side;
	const minX = key.x * side, minZ = key.z * side, maxX = minX + side, maxZ = minZ + side;
	const middle = [ 0.5 * ( minX + maxX ), 0.5 * ( ground.low + ground.high ), 0.5 * ( minZ + maxZ ) ];
	let forward = [ middle[ 0 ] - eye[ 0 ], middle[ 1 ] - eye[ 1 ], middle[ 2 ] - eye[ 2 ] ];
	const length = Math.hypot( forward[ 0 ], forward[ 1 ], forward[ 2 ] );
	forward = [ forward[ 0 ] / length, forward[ 1 ] / length, forward[ 2 ] / length ];

	// right = forward x up(0, 1, 0)
	let right = [ - forward[ 2 ], 0, forward[ 0 ] ];
	const rightLength = Math.hypot( right[ 0 ], right[ 2 ] );

	// (Straight down on it from high over it: any level way will do for the picture's right.)
	right = rightLength * rightLength < 1e-6 ? [ 1, 0, 0 ] : [ right[ 0 ] / rightLength, 0, right[ 2 ] / rightLength ];
	const up = [
		right[ 1 ] * forward[ 2 ] - right[ 2 ] * forward[ 1 ],
		right[ 2 ] * forward[ 0 ] - right[ 0 ] * forward[ 2 ],
		right[ 0 ] * forward[ 1 ] - right[ 1 ] * forward[ 0 ] ];

	// What the picture must hold: the tile's ground, and the tallest plants on it.
	let left = Infinity, rightmost = - Infinity, bottom = Infinity, topmost = - Infinity;

	for ( let corner = 0; corner < 8; corner ++ ) {

		const ox = ( ( corner & 1 ) === 0 ? minX : maxX ) - eye[ 0 ];
		const oy = ( ( corner & 2 ) === 0 ? ground.low - 0.05 : ground.high + TallestPlants ) - eye[ 1 ];
		const oz = ( ( corner & 4 ) === 0 ? minZ : maxZ ) - eye[ 2 ];
		const along = ox * forward[ 0 ] + oy * forward[ 1 ] + oz * forward[ 2 ];
		if ( along < 0.2 ) return null;

		const x = ( ox * right[ 0 ] + oy * right[ 1 ] + oz * right[ 2 ] ) / along, y = ( ox * up[ 0 ] + oy * up[ 1 ] + oz * up[ 2 ] ) / along;
		left = Math.min( left, x );
		rightmost = Math.max( rightmost, x );
		bottom = Math.min( bottom, y );
		topmost = Math.max( topmost, y );

	}

	// (A texel's margin all round, so that the ground at the tile's very edge is inside.)
	const padX = ( rightmost - left ) * 1.5 / PictureWidth, padY = ( topmost - bottom ) * 1.5 / PictureHeight;
	left -= padX;
	rightmost += padX;
	bottom -= padY;
	topmost += padY;

	// The plants in front of the tile stand in front of its ground: low down, those as far in front
	// as the tallest are seen over the slant from the eye.
	const nearestX = Math.min( Math.max( eye[ 0 ], minX ), maxX ), nearestZ = Math.min( Math.max( eye[ 2 ], minZ ), maxZ );
	const flat = Math.max( Math.hypot( eye[ 0 ] - nearestX, eye[ 2 ] - nearestZ ), 0.5 );
	const slant = Math.max( ( eye[ 1 ] - ground.low ) / flat, 0.02 );
	const inFront = Math.min( Math.max( SeenThrough / slant, 0.5 ), 1.5 * side );
	const acrossX = eye[ 0 ] - 0.5 * ( minX + maxX ), acrossZ = eye[ 2 ] - 0.5 * ( minZ + maxZ );
	const acrossLength = Math.hypot( acrossX, acrossZ );
	const toEyeX = acrossLength * acrossLength > 1e-6 ? acrossX / acrossLength : 0;   // (none: straight over it)
	const toEyeZ = acrossLength * acrossLength > 1e-6 ? acrossZ / acrossLength : 0;
	const regionMin = [ Math.min( minX, minX + toEyeX * inFront ) - 0.5, Math.min( minZ, minZ + toEyeZ * inFront ) - 0.5 ];
	const regionMax = [ Math.max( maxX, maxX + toEyeX * inFront ) + 0.5, Math.max( maxZ, maxZ + toEyeZ * inFront ) + 0.5 ];

	// Near and far: round all of that.
	let near = Infinity, far = 0;

	for ( let corner = 0; corner < 8; corner ++ ) {

		const px = ( ( corner & 1 ) === 0 ? regionMin[ 0 ] : regionMax[ 0 ] ) - eye[ 0 ];
		const py = ( ( corner & 2 ) === 0 ? ground.low - 0.5 : ground.high + 1 ) - eye[ 1 ];
		const pz = ( ( corner & 4 ) === 0 ? regionMin[ 1 ] : regionMax[ 1 ] ) - eye[ 2 ];
		const along = px * forward[ 0 ] + py * forward[ 1 ] + pz * forward[ 2 ];
		near = Math.min( near, along );
		far = Math.max( far, along );

	}

	near = Math.max( near * 0.9, 0.1 );
	far = far * 1.1 + 1;

	const view = createLookAt( eye, [ eye[ 0 ] + forward[ 0 ], eye[ 1 ] + forward[ 1 ], eye[ 2 ] + forward[ 2 ] ], up );
	const projection = createPerspectiveOffCenter( left * near, rightmost * near, bottom * near, topmost * near, near, far );
	projection[ 5 ] = - projection[ 5 ];   // M22: Vulkan's clip space has +Y pointing down (the shaders turn it back for WebGPU)
	projection[ 9 ] = - projection[ 9 ];   // M32
	const frustum = [ 0.5 * ( rightmost - left ), 0.5 * ( topmost - bottom ), 0.5 * ( left + rightmost ), 0.5 * ( bottom + topmost ) ];
	const span = Math.min( Math.max( Math.floor( roundUpToPowerOf2( Math.floor( flat / AcrossPerSpan ) + 1 ) / 2 ), 1 ), MostSpan );

	return { tile: key, eye: [ ...eye ], right, up, forward, frustum, near, far, viewProjection: multiply( view, projection ), regionMin, regionMax, span };

}

// Kept and used again by `plan`, which is called every frame.
const _middle = [ 0, 0, 0 ], _fromThen = [ 0, 0, 0 ], _fromNow = [ 0, 0, 0 ];

export class FarTiles {

	/**
	 * @param {GPUDevice} device
	 * @param {number} samples - Samples per pixel a picture is drawn with (samplesFor).
	 * @return {Promise<FarTiles>}
	 */
	static async create( device, samples, pictures = DefaultPictures, relit = true ) {

		const far = new FarTiles( device, samples, pictures, relit );
		const resolveCode = await loadShader( new URL( '../shaders/far_resolve.comp.wgsl', import.meta.url ) );
		const compressCode = await loadShader( new URL( '../shaders/far_compress.comp.wgsl', import.meta.url ) );

		// A picture drawn: its samples averaged into one colour a pixel, and how far off each pixel's first thing is ...
		const resolveLayout = createBindGroupLayout( device, 0, [ resolveCode ] );
		far._resolvePipeline = createComputePipeline(
			device, device.createPipelineLayout( { bindGroupLayouts: [ resolveLayout ] } ), await createShaderModule( device, resolveCode, 'far_resolve.comp' ), 'far resolve' );
		far._resolveGroup = device.createBindGroup( {
			layout: resolveLayout,
			entries: [
				{ binding: 0, resource: far._drawn.colorView },
				{ binding: 1, resource: far._drawn.depthView },
				{ binding: 2, resource: far._flat.createView() },
				{ binding: 3, resource: { buffer: far._depths } },
				far._push.entry,
			],
		} );

		// ... and those compressed, block by block.
		if ( far.compressed ) {

			const compressLayout = createBindGroupLayout( device, 0, [ compressCode ] );
			far._compressPipeline = createComputePipeline(
				device, device.createPipelineLayout( { bindGroupLayouts: [ compressLayout ] } ), await createShaderModule( device, compressCode, 'far_compress.comp' ), 'far compress' );
			far._compressGroup = device.createBindGroup( {
				layout: compressLayout,
				entries: [
					{ binding: 0, resource: far._flat.createView() },
					{ binding: 1, resource: { buffer: far._blocks } },
					far._push.entry,
				],
			} );

		}

		return far;

	}

	constructor( device, samples, pictures = DefaultPictures, relit = true ) {

		this.device = device;

		/**
		 * True if each picture is drawn twice, under a white sun alone and under a white sky alone, and
		 * the light there is is put on as it is shown: clouds passing and the sun's light changing then
		 * leave no picture out of date. (Not in the original, which keeps the light of the moment a picture was drawn.)
		 */
		this.relit = relit;

		/** True if the atlas is compressed. */
		this.compressed = device.features.has( 'texture-compression-bc' );

		const largest = Math.min( device.limits.maxTextureDimension2D, 16384 );
		this._columns = Math.min( MostColumns, Math.floor( largest / PictureWidth ) );
		const most = Math.min( Math.max( pictures, 256 ), MostPictures );
		const rows = Math.min( Math.floor( ( this.compressed ? most : most / 2 ) / this._columns ), Math.floor( largest / PictureHeight ) );

		/** How many pictures the atlas holds. */
		this.capacity = this._columns * rows;

		this._pictures = new Map();
		this._bySlot = new Array( this.capacity ).fill( null );
		this._freeSlots = [];
		this._retiring = [];
		this._fading = [];
		this._ground = new Map();
		this._leaves = [];
		this._wanted = [];
		this._ahead = [];
		this._nearness = 4;
		this._frame = 0;
		this._now = 0;
		this._seenCount = 0;

		// What of each place in the atlas the GPU's list holds: a place's version goes up whenever
		// what is there changes, and the list is written again only where it holds an older one
		// (or while the picture there fades in).
		this._slotVersion = new Int32Array( this.capacity );
		this._inFade = new Uint8Array( this.capacity );
		this._written = new Int32Array( this.capacity ).fill( - 1 );

		const atlasSize = [ this._columns * PictureWidth, rows * PictureHeight ];

		/** All the pictures, side by side: compressed to BC6H (16 bytes for 16 texels) where the GPU can sample that, as every desktop GPU can. */
		this.atlas = device.createTexture( {
			label: 'far atlas', size: atlasSize, format: this.compressed ? 'bc6h-rgb-ufloat' : 'rgba16float',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		} );

		/** Where the pictures are lit as they are shown: what each gives back of the sky's light, beside what it gives back of the sun's in the first. */
		this.atlasSky = ! relit ? this.atlas : device.createTexture( {
			label: 'far atlas, sky', size: atlasSize, format: this.compressed ? 'bc6h-rgb-ufloat' : 'rgba16float',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		} );

		/** ... and how far off the first thing each of their pixels shows is, as a share of each one's near to far distance (16 bits). */
		this.depthAtlas = device.createTexture( {
			label: 'far depth atlas', size: atlasSize, format: 'r16unorm',
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
		} );

		// Where a picture is drawn before it goes into the atlas.
		this._drawn = new SceneTargets( device, { width: PictureWidth, height: PictureHeight }, samples );
		this._flat = device.createTexture( {
			label: 'far picture', size: [ PictureWidth, PictureHeight ], format: 'rgba16float',
			usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
		} );
		this._blocks = device.createBuffer( { label: 'far blocks', size: PictureWidth / 4 * ( PictureHeight / 4 ) * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC } );
		this._depths = device.createBuffer( { label: 'far depths', size: PictureWidth * PictureHeight * 2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC } );

		/** The list of tiles and pictures (include/far_tiles.wgsl, FarTileList). */
		this.list = device.createBuffer( { label: 'far tile list', size: TableInts * 4 + this.capacity * PictureBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST } );
		this._table = new Int32Array( TableInts );
		this._gpuPicture = new ArrayBuffer( PictureBytes );
		this._gpuF32 = new Float32Array( this._gpuPicture );
		this._gpuI32 = new Int32Array( this._gpuPicture );

		for ( let slot = this.capacity - 1; slot >= 0; slot -- ) this._freeSlots.push( slot );

		// To begin with every place is empty (a picture's size of -1 says so): all told at once.
		const empty = new Int32Array( this.capacity * PictureBytes / 4 );
		for ( let slot = 0; slot < this.capacity; slot ++ ) empty[ slot * PictureBytes / 4 + 20 ] = - 1;
		device.queue.writeBuffer( this.list, TableInts * 4, empty );
		this._written.fill( 0 );

		// The resolve's and the compressor's constants, a block for each picture drawn in a frame.
		this._push = new PushConstants( device, 4 * MostPerFrame + 4 );
		this._constants = new Int32Array( 4 );
		this._constantsF32 = new Float32Array( this._constants.buffer );

		/** True if any tile has a picture to show. */
		this.anyShown = false;

		/** True if this frame some tile in view had no picture of its own yet. */
		this.anyMissing = false;

		/** About how many blades may be drawn into pictures this frame. */
		this.budgetNow = Budget;

	}

	/** Where a picture is drawn before it goes into the atlas. */
	get target() {

		return this._drawn;

	}

	/** How many tiles there were round the camera this frame (in view or nearly), how many of them were in view, and how many pictures are kept. */
	get counts() {

		return { tiles: this._leaves.length, inView: this._seenCount, kept: this._pictures.size };

	}

	// ---- Planning: which tiles there are, and which to draw ----

	/**
	 * Works out this frame's tiles round the camera, and which of them are to be drawn, the most
	 * wanted first. The caller draws as many of the jobs as `budgetNow` allows, calling `drawn`
	 * after each, then `endDrawing`.
	 *
	 * @param {Array<number>} eye
	 * @param {Float32Array} viewProjection
	 * @param {Float32Array} aroundView - A wider view than the camera's: the tiles in it but out of view are drawn too, when there is time to spare.
	 * @param {number} pixel - The angle one pixel of the screen covers (radians).
	 * @param {Array<number>} toSun
	 * @param {?Object} land
	 * @param {Array} jobs - Filled with the pictures to draw.
	 */
	plan( eye, viewProjection, aroundView, pixel, toSun, land, jobs ) {

		this._frame ++;
		this._now = performance.now() / 1000;
		this._push.reset();
		jobs.length = 0;
		this._leaves.length = 0;
		this._wanted.length = 0;
		this._ahead.length = 0;
		this._settle();

		// The tiles in view, or nearly: cut in four, from the largest down, while near.
		const inView = new Frustum( viewProjection );
		const around = new Frustum( aroundView );
		this._nearness = Math.min( Math.max( 1 / ( MostPixelsAcross * pixel ), 2 ), 64 );
		const top = Smallest * ( 1 << ( Sizes - 1 ) );
		const x0 = Math.floor( ( eye[ 0 ] - Farthest ) / top ), x1 = Math.floor( ( eye[ 0 ] + Farthest ) / top );
		const z0 = Math.floor( ( eye[ 2 ] - Farthest ) / top ), z1 = Math.floor( ( eye[ 2 ] + Farthest ) / top );

		for ( let z = z0; z <= z1; z ++ ) {

			for ( let x = x0; x <= x1; x ++ ) {

				this._visit( new Key( Sizes - 1, x, z ), eye, around, land, false );

			}

		}

		let anyMissing = false;
		this._seenCount = 0;

		for ( const { key, quiet } of this._leaves ) {

			const ground = this._groundOf( key, land );
			const side = key.side;
			const minX = key.x * side, minZ = key.z * side, maxX = minX + side, maxZ = minZ + side;
			const middle = _middle;
			middle[ 0 ] = 0.5 * ( minX + maxX ); middle[ 1 ] = 0.5 * ( ground.low + ground.high ); middle[ 2 ] = 0.5 * ( minZ + maxZ );
			const distance = Math.hypot( eye[ 0 ] - middle[ 0 ], eye[ 1 ] - middle[ 1 ], eye[ 2 ] - middle[ 2 ] );
			const seen = inView.sees( minX, ground.low - 1, minZ, maxX, ground.high + 1, maxZ );
			this._seenCount += seen ? 1 : 0;
			const picture = this._pictures.get( key.id );

			if ( picture === undefined ) {

				// In view, nearest first; then those just out of it. (Not one the larger tile it is part of is being made from.)
				if ( ! quiet ) {

					anyMissing ||= seen;
					this._wanted.push( { key, order: ( seen ? - 2e6 : - 1e6 ) + distance } );

				}

				continue;

			}

			if ( seen ) picture.lastShown = this._frame;

			// How far out of date it is: 1 is as far as it may be.
			const fromThen = _fromThen, fromNow = _fromNow;
			fromThen[ 0 ] = middle[ 0 ] - picture.eye[ 0 ]; fromThen[ 1 ] = middle[ 1 ] - picture.eye[ 1 ]; fromThen[ 2 ] = middle[ 2 ] - picture.eye[ 2 ];
			fromNow[ 0 ] = middle[ 0 ] - eye[ 0 ]; fromNow[ 1 ] = middle[ 1 ] - eye[ 1 ]; fromNow[ 2 ] = middle[ 2 ] - eye[ 2 ];
			const turn = angle( fromThen, fromNow ) / MostTurn;
			const nearer = Math.abs( Math.log( distance / Math.max( Math.hypot( fromThen[ 0 ], fromThen[ 1 ], fromThen[ 2 ] ), 1e-3 ) ) ) / Math.log( MostNearer );
			const sun = angle( picture.toSun, toSun ) / ( this.relit ? MostSunMoveRelit : MostSunMove );
			const stale = Math.max( turn, Math.max( nearer, sun ) );
			if ( stale > 1 && seen ) this._wanted.push( { key, order: - stale } );

		}

		// The four parts of the tiles soon to be cut: wanted after whatever is in view with no picture, and
		// before pictures only out of date. (Those there are, are kept: counted as shown.)
		for ( const key of this._ahead ) {

			if ( ! this._pictures.has( key.id ) ) continue;   // (its own first)

			for ( let n = 0; n < 4; n ++ ) {

				const part = key.child( n );
				const ground = this._groundOf( part, land );
				if ( ! ground.known ) continue;

				const side = part.side, minX = part.x * side, minZ = part.z * side;
				if ( ! around.sees( minX, ground.low - 1, minZ, minX + side, ground.high + 1, minZ + side ) ) continue;

				const picture = this._pictures.get( part.id );
				if ( picture !== undefined ) { picture.lastShown = this._frame; continue; }

				this._wanted.push( { key: part, order: - 1e5 + Math.hypot( eye[ 0 ] - minX - 0.5 * side, eye[ 2 ] - minZ - 0.5 * side ) } );

			}

		}

		this.budgetNow = anyMissing ? FillBudget : Budget;
		this.anyMissing = anyMissing;
		this._wanted.sort( ( a, b ) => a.order - b.order );

		for ( const { key } of this._wanted ) {

			if ( jobs.length >= MostPerFrame ) break;

			const job = makeJob( key, this._groundOf( key, land ), eye );
			if ( job !== null ) jobs.push( job );

		}

	}

	/** Lets go of the places of pictures that have been faded out of, and forgets fades that are over. */
	_settle() {

		for ( let n = this._retiring.length - 1; n >= 0; n -- ) {

			if ( this._retiring[ n ].until <= this._now ) {

				const slot = this._retiring[ n ].slot;
				this._bySlot[ slot ] = null;
				this._slotVersion[ slot ] ++;
				this._freeSlots.push( slot );
				this._retiring.splice( n, 1 );

			}

		}

		for ( let n = this._fading.length - 1; n >= 0; n -- ) {

			const picture = this._fading[ n ];

			if ( this._now - picture.fadeStart >= FadeSeconds || this._bySlot[ picture.slot ] !== picture ) {

				// (Written once more, faded in all the way.)
				this._inFade[ picture.slot ] = 0;
				this._slotVersion[ picture.slot ] ++;
				this._fading.splice( n, 1 );

			}

		}

	}

	/**
	 * Adds a tile, or the tiles it is cut into, to this frame's: cut while near - its nearest
	 * point, ground and plants, to the eye, wherever the eye is (high over it as well as across) -
	 * and while a tile that is no longer to be cut has no picture but the smaller ones do, those
	 * stay until it has one.
	 *
	 * @param {boolean} quiet - True if it is one of those staying: it is shown, but no picture is drawn for it.
	 */
	_visit( key, eye, around, land, quiet ) {

		const side = key.side;
		const minX = key.x * side, minZ = key.z * side, maxX = minX + side, maxZ = minZ + side;
		const clampedX = Math.min( Math.max( eye[ 0 ], minX ), maxX ), clampedZ = Math.min( Math.max( eye[ 2 ], minZ ), maxZ );
		if ( Math.hypot( eye[ 0 ] - clampedX, eye[ 2 ] - clampedZ ) > Farthest ) return;   // (beyond the tiles' reach even across: not worth knowing its ground)

		const ground = this._groundOf( key, land );
		if ( ! ground.known ) return;   // not known yet: asked again next frame

		// The box its ground and plants are in, and how near and how far from the eye that is.
		const lowY = ground.low, highY = ground.high + TallestPlants;
		const clampedY = Math.min( Math.max( eye[ 1 ], lowY ), highY );
		const nearest = Math.hypot( eye[ 0 ] - clampedX, eye[ 1 ] - clampedY, eye[ 2 ] - clampedZ );
		if ( nearest > Farthest ) return;

		const apart = Math.hypot(
			Math.max( Math.abs( eye[ 0 ] - minX ), Math.abs( eye[ 0 ] - maxX ) ),
			Math.max( Math.abs( eye[ 1 ] - lowY ), Math.abs( eye[ 1 ] - highY ) ),
			Math.max( Math.abs( eye[ 2 ] - minZ ), Math.abs( eye[ 2 ] - maxZ ) ) );
		if ( apart < Start ) return;   // all of it near enough to be drawn every frame

		if ( ! around.sees( minX, lowY - 1, minZ, maxX, highY + 1, maxZ ) ) return;   // out of view: nothing to draw

		const cut = key.size > 0 && nearest < this._nearness * side;
		const waiting = key.size > 0 && ! cut && ! this._pictures.has( key.id ) && this._anyChildPicture( key );

		if ( ! cut && ! waiting ) {

			this._leaves.push( { key, quiet } );
			if ( key.size > 0 && ! quiet && nearest < AheadOfCut * this._nearness * side ) this._ahead.push( key );   // soon to be cut
			return;

		}

		if ( waiting && ! quiet ) {

			// It is wanted all the same, as if in view without a picture: its own replaces those it is made from.
			this._wanted.push( { key, order: - 2e6 + nearest } );

		}

		for ( let n = 0; n < 4; n ++ ) this._visit( key.child( n ), eye, around, land, quiet || waiting );

	}

	_anyChildPicture( key ) {

		for ( let n = 0; n < 4; n ++ ) if ( this._pictures.has( key.child( n ).id ) ) return true;
		return false;

	}

	/** How high a tile's ground lies, from a few samples of the land over it (kept: the land does not change). */
	_groundOf( key, land ) {

		if ( land === null ) return Level;

		const known = this._ground.get( key.id );
		if ( known !== undefined ) return known;

		const side = key.side;
		const samples = Math.min( Math.max( Math.trunc( side / 8 ) + 2, 3 ), 9 );
		let low = Infinity, high = - Infinity;
		const minX = key.x * side, minZ = key.z * side;
		const TileSize = GrassField.TileSize;

		for ( let j = 0; j < samples; j ++ ) {

			for ( let i = 0; i < samples; i ++ ) {

				const atX = minX + i * ( side / ( samples - 1 ) ), atZ = minZ + j * ( side / ( samples - 1 ) );
				const tx = Math.floor( atX / TileSize ), tz = Math.floor( atZ / TileSize );
				if ( ! land.tryTile( tx, tz, tileGround ) ) return NotKnown;   // not known yet: asked again next frame

				const height = tileGround.height + tileGround.slopeX * ( atX - tx * TileSize ) + tileGround.slopeZ * ( atZ - tz * TileSize );
				low = Math.min( low, height );
				high = Math.max( high, height );

			}

		}

		// (Between the samples the ground may rise or fall a little further.)
		const between = 0.15 * ( high - low ) + 0.05 * side / ( samples - 1 );
		const made = { low: low - between, high: high + between, known: true };
		this._ground.set( key.id, made );
		return made;

	}

	// ---- Keeping the pictures ----

	/**
	 * Before a job's picture is drawn: finds it a place of its own in the atlas, where it will fade
	 * in over whatever its tile showed before (its last picture keeps its place until then).
	 *
	 * @return {number} The place, to hand to `store`; -1 if there is none to be had (the picture is then not drawn).
	 */
	place( job, toSun ) {

		const key = job.tile;
		const slot = this._freeSlot();
		if ( slot < 0 ) return - 1;

		const picture = {
			key, slot, eye: job.eye, forward: job.forward, near: job.near, far: job.far, toSun: [ ...toSun ],
			viewProjection: job.viewProjection, lastShown: this._frame,

			// When it started fading in (s), and what it fades in from, a quarter of its tile at a
			// time: a picture's slot, or -1 for the ground without one.
			fadeStart: this._now, from: [ - 1, - 1, - 1, - 1 ],
		};
		this._shownBefore( key, picture.from );

		const last = this._pictures.get( key.id );
		if ( last !== undefined ) this._retiring.push( { slot: last.slot, until: this._now + FadeSeconds + 0.1 } );

		this._pictures.set( key.id, picture );
		this._bySlot[ slot ] = picture;
		this._slotVersion[ slot ] ++;
		this._inFade[ slot ] = 1;
		this._fading.push( picture );
		return slot;

	}

	/** What a tile showed, a quarter at a time: its own picture; else the larger tile's it was cut from; else the smaller ones' it is made from, where there are any. */
	_shownBefore( key, from ) {

		const own = this._pictures.get( key.id );

		if ( own !== undefined ) {

			from.fill( own.slot );
			return;

		}

		for ( let larger = key.parent; larger.size < Sizes; larger = larger.parent ) {

			const covering = this._pictures.get( larger.id );

			if ( covering !== undefined ) {

				from.fill( covering.slot );
				return;

			}

		}

		for ( let n = 0; n < 4; n ++ ) {

			const part = key.size > 0 ? this._pictures.get( key.child( n ).id ) : undefined;
			from[ n ] = part !== undefined ? part.slot : - 1;

		}

	}

	/** A free place in the atlas: one never used or let go of, else the place of the picture unseen the longest (not one seen this frame, nor one faded from now). */
	_freeSlot() {

		if ( this._freeSlots.length > 0 ) return this._freeSlots.pop();

		let oldest = null;

		for ( const picture of this._pictures.values() ) {

			if ( picture.lastShown < this._frame && ( oldest === null || picture.lastShown < oldest.lastShown ) && ! this._fadedFrom( picture.slot ) ) oldest = picture;

		}

		if ( oldest === null ) return - 1;

		this._pictures.delete( oldest.key.id );
		this._bySlot[ oldest.slot ] = null;
		this._slotVersion[ oldest.slot ] ++;
		return oldest.slot;

	}

	_fadedFrom( slot ) {

		for ( const picture of this._fading ) if ( picture.from.includes( slot ) ) return true;
		return false;

	}

	/**
	 * After a job's picture has been drawn into `target`: records putting it into its place in the
	 * atlases - averaged to one colour a pixel, compressed, copied; and how far off each pixel's
	 * first thing is, copied beside it.
	 *
	 * @param {number} slot - Its place, as `place` gave it.
	 * @param {boolean} [sky=false] - True for the picture drawn under the sky's light alone (`relit`): it goes into the second atlas, and its depths, the same, are not kept again.
	 */
	store( encoder, slot, job, sky = false ) {

		this._constants[ 0 ] = PictureWidth;
		this._constants[ 1 ] = PictureHeight;
		this._constantsF32[ 2 ] = job.near;
		this._constantsF32[ 3 ] = job.far;

		let pass = encoder.beginComputePass( { label: 'far resolve' } );
		pass.setPipeline( this._resolvePipeline );
		pass.setBindGroup( 0, this._resolveGroup, [ this._push.push( this._constants ) ] );
		pass.dispatchWorkgroups( PictureWidth / 16, PictureHeight / 8, 1 );
		pass.end();

		const origin = [ slot % this._columns * PictureWidth, Math.floor( slot / this._columns ) * PictureHeight ];
		const extent = [ PictureWidth, PictureHeight ];
		const atlas = sky ? this.atlasSky : this.atlas;

		// The depths, beside it.
		if ( ! sky ) encoder.copyBufferToTexture( { buffer: this._depths, bytesPerRow: PictureWidth * 2, rowsPerImage: PictureHeight }, { texture: this.depthAtlas, origin }, extent );

		if ( this.compressed ) {

			// The colours into blocks, in the buffer ...
			this._constants[ 0 ] = PictureWidth / 4;
			this._constants[ 1 ] = PictureHeight / 4;
			this._constants[ 2 ] = 0;
			this._constants[ 3 ] = 0;
			pass = encoder.beginComputePass( { label: 'far compress' } );
			pass.setPipeline( this._compressPipeline );
			pass.setBindGroup( 0, this._compressGroup, [ this._push.push( this._constants ) ] );
			pass.dispatchWorkgroups( Math.floor( ( PictureWidth / 4 + 7 ) / 8 ), Math.floor( ( PictureHeight / 4 + 7 ) / 8 ), 1 );
			pass.end();

			// ... and into the atlas - which the next picture's ground may look at as it is drawn.
			encoder.copyBufferToTexture( { buffer: this._blocks, bytesPerRow: PictureWidth / 4 * 16, rowsPerImage: PictureHeight / 4 }, { texture: atlas, origin }, extent );

		} else {

			encoder.copyTextureToTexture( { texture: this._flat }, { texture: atlas, origin }, extent );

		}

	}

	// ---- Telling the GPU ----

	/**
	 * After the frame's pictures: writes the list - which picture shows each tile (its own; while
	 * it has none, the larger tile's it was cut from, or the smaller ones' it is made from), and
	 * for every picture where it is in the atlas and how far it has faded in, from what.
	 */
	endDrawing() {

		const table = this._table;
		table.fill( 0 );
		this.anyShown = false;

		for ( const { key } of this._leaves ) {

			const own = this._pictures.get( key.id );

			if ( own !== undefined ) {

				this._put( table, own );
				continue;

			}

			let covered = false;

			for ( let larger = key.parent; larger.size < Sizes && ! covered; larger = larger.parent ) {

				const covering = this._pictures.get( larger.id );

				if ( covering !== undefined ) {

					this._put( table, covering );
					covered = true;

				}

			}

			for ( let n = 0; n < 4 && ! covered && key.size > 0; n ++ ) {

				const part = this._pictures.get( key.child( n ).id );
				if ( part !== undefined ) this._put( table, part );

			}

		}

		const queue = this.device.queue;
		queue.writeBuffer( this.list, 0, table );

		// The pictures: only where the list holds an older one, or one fading in.
		const atlasWidth = this._columns * PictureWidth, atlasHeight = this.capacity / this._columns * PictureHeight;
		const f32 = this._gpuF32, i32 = this._gpuI32;

		for ( let slot = 0; slot < this.capacity; slot ++ ) {

			if ( this._written[ slot ] === this._slotVersion[ slot ] && ! this._inFade[ slot ] ) continue;

			this._written[ slot ] = this._slotVersion[ slot ];
			const picture = this._bySlot[ slot ];
			f32.fill( 0 );

			if ( picture === null ) {

				i32[ 20 ] = - 1;

			} else {

				f32.set( picture.viewProjection, 0 );
				f32[ 16 ] = ( slot % this._columns * PictureWidth + 0.5 ) / atlasWidth;
				f32[ 17 ] = ( Math.floor( slot / this._columns ) * PictureHeight + 0.5 ) / atlasHeight;
				f32[ 18 ] = ( PictureWidth - 1 ) / atlasWidth;
				f32[ 19 ] = ( PictureHeight - 1 ) / atlasHeight;
				i32[ 20 ] = picture.key.size;
				i32[ 21 ] = picture.key.x;
				i32[ 22 ] = picture.key.z;
				i32[ 24 ] = picture.from[ 0 ] + 1;
				i32[ 25 ] = picture.from[ 1 ] + 1;
				i32[ 26 ] = picture.from[ 2 ] + 1;
				i32[ 27 ] = picture.from[ 3 ] + 1;
				f32[ 28 ] = Math.min( Math.max( ( this._now - picture.fadeStart ) / FadeSeconds, 0 ), 1 );
				f32.set( picture.eye, 32 );
				f32[ 35 ] = picture.near;
				f32.set( picture.forward, 36 );
				f32[ 39 ] = picture.far;

			}

			queue.writeBuffer( this.list, TableInts * 4 + slot * PictureBytes, this._gpuPicture );

		}

		this._push.upload();

	}

	_put( table, picture ) {

		const key = picture.key;
		const cell = ( key.size * TableSide + ( key.z & ( TableSide - 1 ) ) ) * TableSide + ( key.x & ( TableSide - 1 ) );

		if ( table[ cell ] === 0 ) {

			table[ cell ] = picture.slot + 1;
			this.anyShown = true;

		}

	}

	dispose() {

		this._blocks.destroy();
		this._depths.destroy();
		this._flat.destroy();
		this.list.destroy();
		this._drawn.dispose();
		this.depthAtlas.destroy();
		if ( this.relit ) this.atlasSky.destroy();
		this.atlas.destroy();

	}

}
