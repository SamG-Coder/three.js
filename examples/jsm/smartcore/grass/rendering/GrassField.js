/**
 * Decides which parts of the lawn are drawn (Rendering/GrassField.cs). The lawn is endless and
 * exists only as a recipe (see shaders/include/plants.wgsl); the ground is cut into square tiles,
 * and every frame this class lists the tiles the camera can see, sorted into levels of detail by
 * distance, and the tiles that can cast a shadow into view. The GPU makes every blade on a listed tile.
 */

import { Frustum } from '../../engine/Frustum.js';
import { LawnCover, newTileGround } from '../lawn/LawnLand.js';

/** Side of a tile in metres. */
export const TileSize = 0.4;

/** Number of levels of detail. Each has half the blades of the one before. */
export const Levels = 10;

/** The levels the lawn is drawn with near the camera; the rest are only for the far tiles' pictures (FarTiles). */
export const NearLevels = 4;

/** Distance (m) at which the ground starts to take over the colour of the thinning blades. */
export const ThinningStart = 12;

/** Distance (m) beyond which no blades are drawn. */
export const DrawDistance = 20;

/**
 * Distance from the camera (m) at which each level of detail ends. The fourth is where the lawn
 * near the camera stops being drawn as blades; past it they are drawn only into the far tiles'
 * pictures, and the last goes on as far as those do.
 */
const LevelEnd = [ 4, 8, ThinningStart, DrawDistance, 40, 80, 160, 320, 640, 1280 ];

/** From this level on, only one cell in two by two is drawn (GrassLayer.strideAt): the same blades, a quarter as many. */
const FirstSparseLevel = 7;

/** ... and from this one, one in four by four. */
const FirstSparserLevel = 9;

/**
 * Only one cell in stride x stride is drawn at a level. Far out the blades go on halving with
 * every doubling of distance, as near: a level's share of its slots falls from 1 to a half across
 * it (keepAt); the level after a sparse one starts at a half (the same blades), and the next, a
 * quarter as many cells, at 1 - and so on, with nothing to see where one gives way to another.
 */
export function strideAt( level ) {

	return level >= FirstSparserLevel ? 4 : level >= FirstSparseLevel ? 2 : 1;

}

/** Distance from the camera (m) at which shadows start to fade, and at which there are none. */
export const ShadowFadeStart = DrawDistance - 2;
export const ShadowEnd = DrawDistance;

/** Distance from the camera (m) within which every blade is drawn, exactly as it is. */
const FullDetailDistance = 2.5;

/** Distance from the camera (m) at which a level of detail starts. */
export function levelStart( level ) {

	return level === 0 ? 0 : LevelEnd[ level - 1 ];

}

/** Tallest thing that grows on the lawn (m); bounds what a tile can contain. */
export const MaxPlantHeight = 0.35;

/** ... and on land, where the grass may grow as long as LawnCover.TallestGrass. */
const MaxPlantHeightOnLand = 0.5;

/** How far plants reach beyond the tile they are rooted in (m). */
const Overhang = 0.15;

/** Longest shadow that is followed back to the plant casting it (m). */
const MaxShadowLength = 2.5;

const Capacity = 32768;

/**
 * How far everything is drawn, and how many tiles there may be, when the lawn is drawn in full
 * detail: every blade, strand, leaf and stone at its full number out to this distance, with no
 * stand-in colours - a reference to measure the stand-ins against.
 */
export const FullDetailReach = 300;
const FullDetailCapacity = 1 << 20;

/** How many lists of tiles there are: one for each TileGroup. */
export const Groups = 5;

/** How far from the camera each group is drawn (m): no further than the last of its kind fades out (GrassLayer). */
const GroupDistance = [ DrawDistance, 22, 10, 18, 20 ];

/** ... and in a far tile's picture, where the grass goes on as far as the picture does. */
const FarGroupDistance = [ Infinity, 22, 10, 18, 20 ];

const FarCapacity = 1 << 19;

/** One entry of the tile list: ten 32-bit words. Mirrors Tile in shaders/include/layer.wgsl. */
const TileWords = 10;
export const TileBytes = 4 * TileWords;

// A tile being listed: x, z (whole numbers); keep; the ground under it, taken as flat - its height
// at the tile's corner (m), and its rise for a metre along x and along z; what covers the ground
// there, packed (four whole numbers).
const tile = new ArrayBuffer( TileBytes );
const tileI32 = new Int32Array( tile );
const tileF32 = new Float32Array( tile );
const tileU32 = new Uint32Array( tile );

/** A list of tiles that grows as it is added to. */
class TileList {

	constructor() {

		this.words = new Int32Array( TileWords * 64 );
		this.count = 0;

	}

	/** Adds the tile being listed. */
	add() {

		if ( ( this.count + 1 ) * TileWords > this.words.length ) {

			const larger = new Int32Array( this.words.length * 2 );
			larger.set( this.words );
			this.words = larger;

		}

		this.words.set( tileI32, this.count ++ * TileWords );

	}

}

function newLists() {

	return Array.from( { length: Groups * Levels }, () => new TileList() );

}

function newRuns() {

	return Array.from( { length: Groups * Levels }, () => ( { first: 0, count: 0, span: 1 } ) );

}

/** The level of detail a tile this far from the camera (m) is drawn at. */
export function levelAt( distance ) {

	let level = 0;
	while ( level < Levels - 1 && distance >= LevelEnd[ level ] ) level ++;
	return level;

}

/**
 * Share of a level's blades that are drawn at a distance. It falls from 1 to one half across each
 * level, which is exactly what the next level starts with, so the lawn thins out gradually
 * instead of in steps. (Each kind of plant also fades out towards the end of its own range; see GrassLayer.)
 */
function keepAt( distance, level ) {

	const start = level === 0 ? FullDetailDistance : levelStart( level );
	const t = Math.min( Math.max( ( distance - start ) / ( LevelEnd[ level ] - start ), 0 ), 1 );
	const keep = 1 - 0.5 * t * t * ( 3 - 2 * t );

	// (A level drawn with the same cells as the one before carries on from where that one ended: a half.)
	return level > 0 && strideAt( level ) === strideAt( level - 1 ) && level >= FirstSparseLevel + 1 ? 0.5 * keep : keep;

}

/** True if what covers a tile's ground (the tile being listed) has anything of a group. */
// One byte of the cover of the tile being listed (LawnCover says which).
function coverByte( at ) {

	return ( tileU32[ 6 + ( at >> 2 ) ] >>> ( 8 * ( at & 3 ) ) ) & 0xFF;

}

/** Whether the tile being listed holds anything of a group (see GroupDistance). */
function holds( group ) {

	switch ( group ) {

		case 0: return coverByte( LawnCover.GrassCover ) !== 0 || coverByte( LawnCover.GrassPatchiness ) !== 0 || coverByte( LawnCover.Tussocks ) !== 0 || coverByte( LawnCover.Thatch ) !== 0 || coverByte( LawnCover.Weeds ) !== 0;
		case 1: return coverByte( LawnCover.Leaves ) !== 0;
		case 2: return coverByte( LawnCover.Mulch ) !== 0;
		case 3: return coverByte( LawnCover.Creepers ) !== 0;
		default: return coverByte( LawnCover.Gravel ) !== 0 || coverByte( LawnCover.Stones ) !== 0;

	}

}

/** Puts the tile being listed on the list of every group that has something on it, and is drawn as far. */
function addTo( lists, level, distance, groupDistance = GroupDistance ) {

	for ( let group = 0; group < Groups; group ++ ) {

		if ( distance < groupDistance[ group ] && holds( group ) ) lists[ group * Levels + level ].add();

	}

}

/** True if a whole rectangle of ground lies on one of the strips or one of the patches. */
function isPaved( paved, patches, minX, minZ, maxX, maxZ ) {

	for ( const strip of paved ) if ( strip.covers( minX, minZ, maxX, maxZ ) ) return true;
	for ( const patch of patches ) if ( patch.covers( minX, minZ, maxX, maxZ ) ) return true;
	return false;

}

/** Copies lists of tiles one after another into the words of a buffer, from a place on, and notes where each went. */
function write( words, capacity, count, lists, runs, span = 1 ) {

	for ( let level = 0; level < Levels; level ++ ) {

		for ( let group = 0; group < Groups; group ++ ) {

			const list = lists[ group * Levels + level ];
			const fitting = Math.min( list.count, capacity - count );
			words.set( list.words.subarray( 0, fitting * TileWords ), count * TileWords );
			const run = runs[ group * Levels + level ];
			run.first = count;
			run.count = fitting;
			run.span = span;
			count += fitting;

		}

	}

	return count;

}

const ground = newTileGround();
const alongX = newTileGround();
const alongZ = newTileGround();

/**
 * The tiles of lawn one far tile's picture is drawn from (collectFarTile), before they are put in
 * the frame's list (placeFarTile): kept and used again.
 */
export class FarListing {

	constructor() {

		this.view = newLists();
		this.shadow = newLists();
		this.boundsMin = [ Infinity, Infinity, Infinity ];
		this.boundsMax = [ - Infinity, - Infinity, - Infinity ];
		this.shadows = false;

		/** Tiles of lawn along a side of each entry (a power of two): see collectFarTile. */
		this.span = 1;

	}

	clear() {

		for ( const list of this.view ) list.count = 0;
		for ( const list of this.shadow ) list.count = 0;
		this.boundsMin = [ Infinity, Infinity, Infinity ];
		this.boundsMax = [ - Infinity, - Infinity, - Infinity ];

	}

}

export class GrassField {

	/**
	 * @param {GPUDevice} device
	 * @param {boolean} [fullDetail=false] - True if everything is drawn at full detail out to fullReach.
	 * @param {number} [fullReach] - How far full detail reaches (m).
	 * @param {number} [capacity] - The most tiles the list holds, if not the usual for its kind.
	 * @param {boolean} [forFarTiles=false] - True for the lists the far tiles' pictures are drawn from (collectFarTile, placeFarTile), one after another in one buffer.
	 */
	constructor( device, fullDetail = false, fullReach = FullDetailReach, forFarTiles = false, capacity = 0 ) {

		this.device = device;
		this.fullDetail = fullDetail;
		this._fullReach = fullReach;
		this.capacity = capacity > 0 ? capacity : forFarTiles ? FarCapacity : fullDetail ? FullDetailCapacity : Capacity;

		/** The tile list (a storage buffer for the vertex shaders). */
		this.tileList = device.createBuffer( { label: 'tile list', size: this.capacity * TileBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST } );
		this._words = new Int32Array( 1024 * TileWords );

		// Each list is a group's tiles at one level of detail: list g * Levels + level.
		this._view = newLists();
		this._shadow = newLists();

		/** Tiles in view, one run per group and level of detail. */
		this.view = newRuns();

		/** Tiles that may cast a shadow into view, one run per group and level of detail. */
		this.shadowCasters = newRuns();

		/** The box around all shadow casters; empty (min above max) if there are none. */
		this.shadowBoundsMin = [ Infinity, Infinity, Infinity ];
		this.shadowBoundsMax = [ - Infinity, - Infinity, - Infinity ];

		this._farCount = 0;

	}

	/** Empties the tile lists: nothing of the lawn is drawn this frame. */
	clear() {

		for ( const run of this.view ) run.count = 0;
		for ( const run of this.shadowCasters ) run.count = 0;
		this.shadowBoundsMin = [ Infinity, Infinity, Infinity ];
		this.shadowBoundsMax = [ - Infinity, - Infinity, - Infinity ];

	}

	/**
	 * Rebuilds the tile lists for a camera and writes them to the buffer.
	 *
	 * @param {Array<number>} eye
	 * @param {Float32Array} viewProjection
	 * @param {Array<number>} toSun - Unit vector towards the sun; shadows are skipped when it is below the horizon.
	 * @param {Array} paved - The strips of ground that are not lawn; tiles wholly on one are left out.
	 * @param {Array} patches
	 * @param {?Object} land - The land the lawn grows on, or null for level lawn that is the same everywhere.
	 * @param {Uint32Array} flatCover - What covers level lawn (LawnCover.of); with land, the land says.
	 */
	update( eye, viewProjection, toSun, paved, patches, land, flatCover ) {

		for ( const list of this._view ) list.count = 0;
		for ( const list of this._shadow ) list.count = 0;
		const frustum = new Frustum( viewProjection );
		const fullDetail = this.fullDetail;

		// A plant's shadow lands up to this far from it, on the side away from the sun.
		const sunUp = toSun[ 1 ] > 0.02;
		const awayX = - toSun[ 0 ], awayZ = - toSun[ 2 ];
		const awayLength = Math.hypot( awayX, awayZ );
		const tallest = land === null ? MaxPlantHeight : MaxPlantHeightOnLand;
		const shadowLength = sunUp ? Math.min( tallest * awayLength / toSun[ 1 ], MaxShadowLength ) : 0;
		const reachX = awayLength * awayLength > 1e-8 ? awayX / awayLength * shadowLength : 0;
		const reachZ = awayLength * awayLength > 1e-8 ? awayZ / awayLength * shadowLength : 0;

		const boundsMin = [ Infinity, Infinity, Infinity ];
		const boundsMax = [ - Infinity, - Infinity, - Infinity ];

		const reach = fullDetail ? this._fullReach : DrawDistance;
		const reachSquared = reach * reach * ( 1 + 1e-12 );
		const range = Math.ceil( reach / TileSize );
		const centreX = Math.floor( eye[ 0 ] / TileSize );
		const centreZ = Math.floor( eye[ 2 ] / TileSize );
		const anyPaving = paved.length > 0 || patches.length > 0;

		ground.height = 0;
		ground.slopeX = 0;
		ground.slopeZ = 0;
		ground.bare = false;
		ground.cover.set( flatCover );

		for ( let z = centreZ - range; z <= centreZ + range; z ++ ) {

			for ( let x = centreX - range; x <= centreX + range; x ++ ) {

				// Level lawn, or the ground under the tile, taken as flat; the tile's box reaches from
				// its lowest corner to the tallest plant over its highest.
				const middleX = ( x + 0.5 ) * TileSize, middleZ = ( z + 0.5 ) * TileSize;
				// (Sooner told by the squares; whether a tile is within reach is settled below, by its distance.)
				const flatX = eye[ 0 ] - middleX, flatZ = eye[ 2 ] - middleZ;
				if ( flatX * flatX + flatZ * flatZ >= reachSquared ) continue;

				if ( land !== null && ( ! land.tryTile( x, z, ground ) || ground.bare ) ) continue;

				const rise = TileSize * ( Math.abs( ground.slopeX ) + Math.abs( ground.slopeZ ) );
				const middle = ground.height + 0.5 * TileSize * ( ground.slopeX + ground.slopeZ );
				const minX = x * TileSize - Overhang, minY = middle - 0.5 * rise - Overhang * rise / TileSize, minZ = z * TileSize - Overhang;
				const maxX = ( x + 1 ) * TileSize + Overhang, maxY = middle + 0.5 * rise + Overhang * rise / TileSize + tallest, maxZ = ( z + 1 ) * TileSize + Overhang;
				const distance = Math.hypot( eye[ 0 ] - middleX, eye[ 1 ] - middle, eye[ 2 ] - middleZ );
				if ( distance >= reach || ( anyPaving && isPaved( paved, patches, minX, minZ, maxX, maxZ ) ) ) continue;

				const level = fullDetail ? 0 : levelAt( distance );
				tileI32[ 0 ] = x;
				tileI32[ 1 ] = z;
				tileF32[ 2 ] = fullDetail ? 1 : keepAt( distance, level );
				tileF32[ 3 ] = ground.height;
				tileF32[ 4 ] = ground.slopeX;
				tileF32[ 5 ] = ground.slopeZ;
				tileU32.set( ground.cover, 6 );

				if ( frustum.sees( minX, minY, minZ, maxX, maxY, maxZ ) ) addTo( this._view, level, fullDetail ? 0 : distance );

				// A tile casts a shadow into view if the box swept by its shadow is in view.
				if ( sunUp && distance < ( fullDetail ? reach : ShadowEnd + shadowLength ) ) {

					if ( frustum.sees( minX + Math.min( reachX, 0 ), minY, minZ + Math.min( reachZ, 0 ), maxX + Math.max( reachX, 0 ), maxY, maxZ + Math.max( reachZ, 0 ) ) ) {

						addTo( this._shadow, level, fullDetail ? 0 : distance );
						boundsMin[ 0 ] = Math.min( boundsMin[ 0 ], minX ); boundsMin[ 1 ] = Math.min( boundsMin[ 1 ], minY ); boundsMin[ 2 ] = Math.min( boundsMin[ 2 ], minZ );
						boundsMax[ 0 ] = Math.max( boundsMax[ 0 ], maxX ); boundsMax[ 1 ] = Math.max( boundsMax[ 1 ], maxY ); boundsMax[ 2 ] = Math.max( boundsMax[ 2 ], maxZ );

					}

				}

			}

		}

		this.shadowBoundsMin = boundsMin;
		this.shadowBoundsMax = boundsMax;
		this._upload();

	}

	_room( tiles ) {

		if ( this._words.length < tiles * TileWords ) this._words = new Int32Array( Math.min( Math.max( tiles, 2 * this._words.length / TileWords ), this.capacity ) * TileWords );
		return this._words;

	}

	_upload() {

		let needed = 0;
		for ( const list of this._view ) needed += list.count;
		for ( const list of this._shadow ) needed += list.count;
		needed = Math.min( needed, this.capacity );
		const words = this._room( needed );

		// Nearest levels first, so that if the list ever overflows it is the far lawn that is cut.
		let count = write( words, this.capacity, 0, this._view, this.view );
		count = write( words, this.capacity, count, this._shadow, this.shadowCasters );
		if ( count > 0 ) this.device.queue.writeBuffer( this.tileList, 0, words.buffer, 0, count * TileBytes );

	}

	// ---- The far tiles' pictures ----

	/** Starts this frame's lists for the far tiles' pictures: they follow one another in the buffer. */
	beginFarTiles() {

		this._farCount = 0;

	}

	/**
	 * Works out the tiles of lawn one far tile's picture is drawn from: every tile in a stretch of
	 * ground (the far tile and the strip in front of it whose plants stand in front of its ground)
	 * that the picture's camera sees, at the level of detail its distance from the camera calls
	 * for, with the grass and weeds going on to the end; and every tile that casts a shadow into
	 * it. Touches nothing of the field's.
	 *
	 * Far off, an entry stands for a block of span x span tiles of lawn, on one plane of ground and
	 * one cover - the land itself is known no finer there - and the GPU makes the same blades in
	 * it, cell by cell, as it would on each tile of it (include/layer.wgsl): the same picture for
	 * a fraction of the processor's work.
	 *
	 * @param {FarListing} into
	 * @param {number} detailScale - The share of its distance each tile counts as at, for its level of detail (FarTiles.detailScale).
	 */
	static collectFarTile( into, eye, viewProjection, detailScale, toSun, land, flatCover, regionMin, regionMax, span, paved, patches ) {

		into.clear();
		into.span = span;
		const frustum = new Frustum( viewProjection );

		const sunUp = toSun[ 1 ] > 0.02;
		const awayX = - toSun[ 0 ], awayZ = - toSun[ 2 ];
		const awayLength = Math.hypot( awayX, awayZ );
		const tallest = land === null ? MaxPlantHeight : MaxPlantHeightOnLand;
		const shadowLength = sunUp ? Math.min( tallest * awayLength / toSun[ 1 ], MaxShadowLength ) : 0;
		const reachX = awayLength * awayLength > 1e-8 ? awayX / awayLength * shadowLength : 0;
		const reachZ = awayLength * awayLength > 1e-8 ? awayZ / awayLength * shadowLength : 0;

		// Shadows from its own map all through, as the lawn near has them - while the sun is up.
		const shadows = sunUp;
		into.shadows = shadows;

		// What casts a shadow into the stretch stands up to a shadow's length sunwards of it.
		const castersMinX = shadows ? Math.min( regionMin[ 0 ], regionMin[ 0 ] - reachX ) : regionMin[ 0 ];
		const castersMinZ = shadows ? Math.min( regionMin[ 1 ], regionMin[ 1 ] - reachZ ) : regionMin[ 1 ];
		const castersMaxX = shadows ? Math.max( regionMax[ 0 ], regionMax[ 0 ] - reachX ) : regionMax[ 0 ];
		const castersMaxZ = shadows ? Math.max( regionMax[ 1 ], regionMax[ 1 ] - reachZ ) : regionMax[ 1 ];
		const boundsMin = into.boundsMin, boundsMax = into.boundsMax;
		const anyPaving = paved.length > 0 || patches.length > 0;

		const step = span;
		const block = TileSize * step;
		const x0 = Math.floor( castersMinX / block ) * step, x1 = Math.floor( castersMaxX / block ) * step;
		const z0 = Math.floor( castersMinZ / block ) * step, z1 = Math.floor( castersMaxZ / block ) * step;

		ground.height = 0;
		ground.slopeX = 0;
		ground.slopeZ = 0;
		ground.bare = false;
		ground.cover.set( flatCover );

		for ( let z = z0; z <= z1; z += step ) {

			for ( let x = x0; x <= x1; x += step ) {

				if ( land !== null && ( ! land.tryTile( x, z, ground ) || ground.bare ) ) continue;

				// A block's ground: the plane through its corner and the corners a block along x and along z.
				let slopeX = ground.slopeX, slopeZ = ground.slopeZ;

				if ( land !== null && step > 1 && land.tryTile( x + step, z, alongX ) && land.tryTile( x, z + step, alongZ ) ) {

					slopeX = ( alongX.height - ground.height ) / block;
					slopeZ = ( alongZ.height - ground.height ) / block;

				}

				const rise = block * ( Math.abs( slopeX ) + Math.abs( slopeZ ) );
				const middle = ground.height + 0.5 * block * ( slopeX + slopeZ );
				const minX = x * TileSize - Overhang, minY = middle - 0.5 * rise - Overhang * rise / block, minZ = z * TileSize - Overhang;
				const maxX = ( x + step ) * TileSize + Overhang, maxY = middle + 0.5 * rise + Overhang * rise / block + tallest, maxZ = ( z + step ) * TileSize + Overhang;
				if ( anyPaving && isPaved( paved, patches, minX, minZ, maxX, maxZ ) ) continue;

				// (As far as it looks on the screen: the picture's detail is the lawn near's at the same size of pixel.)
				const distance = detailScale * Math.hypot( eye[ 0 ] - ( x + 0.5 * step ) * TileSize, eye[ 1 ] - middle, eye[ 2 ] - ( z + 0.5 * step ) * TileSize );
				const level = levelAt( distance );
				tileI32[ 0 ] = x;
				tileI32[ 1 ] = z;
				tileF32[ 2 ] = keepAt( distance, level );
				tileF32[ 3 ] = ground.height;
				tileF32[ 4 ] = slopeX;
				tileF32[ 5 ] = slopeZ;
				tileU32.set( ground.cover, 6 );

				const inStretch = maxX > regionMin[ 0 ] && minX < regionMax[ 0 ] && maxZ > regionMin[ 1 ] && minZ < regionMax[ 1 ];
				if ( inStretch && frustum.sees( minX, minY, minZ, maxX, maxY, maxZ ) ) addTo( into.view, level, distance, FarGroupDistance );

				if ( shadows ) {

					const sweptMinX = minX + Math.min( reachX, 0 ), sweptMinZ = minZ + Math.min( reachZ, 0 );
					const sweptMaxX = maxX + Math.max( reachX, 0 ), sweptMaxZ = maxZ + Math.max( reachZ, 0 );
					const shadesStretch = sweptMaxX > regionMin[ 0 ] && sweptMinX < regionMax[ 0 ] && sweptMaxZ > regionMin[ 1 ] && sweptMinZ < regionMax[ 1 ];

					if ( shadesStretch && frustum.sees( sweptMinX, minY, sweptMinZ, sweptMaxX, maxY, sweptMaxZ ) ) {

						addTo( into.shadow, level, distance, FarGroupDistance );
						boundsMin[ 0 ] = Math.min( boundsMin[ 0 ], minX ); boundsMin[ 1 ] = Math.min( boundsMin[ 1 ], minY ); boundsMin[ 2 ] = Math.min( boundsMin[ 2 ], minZ );
						boundsMax[ 0 ] = Math.max( boundsMax[ 0 ], maxX ); boundsMax[ 1 ] = Math.max( boundsMax[ 1 ], maxY ); boundsMax[ 2 ] = Math.max( boundsMax[ 2 ], maxZ );

					}

				}

			}

		}

	}

	/**
	 * Puts a far tile's tiles of lawn (collectFarTile) in this frame's list, after those already
	 * put there, and returns where they are: `{ view, shadowCasters, shadowBoundsMin, shadowBoundsMax, shadows }`
	 * - the tiles it sees and those that cast shadows into it, a run per group and level; the box
	 * round the shadow casters (empty if none); and whether it has shadows from a shadow map at
	 * all (not while the sun is down). Null if the buffer is full.
	 */
	placeFarTile( listing ) {

		let needed = 0;
		for ( const list of listing.view ) needed += list.count;
		for ( const list of listing.shadow ) needed += list.count;
		if ( this._farCount + needed > this.capacity ) return null;

		const view = newRuns(), shadowCasters = newRuns();
		const words = this._room( needed );
		const first = this._farCount;
		let count = write( words, needed, 0, listing.view, view, listing.span );
		count = write( words, needed, count, listing.shadow, shadowCasters, listing.span );
		for ( const run of view ) run.first += first;
		for ( const run of shadowCasters ) run.first += first;
		if ( count > 0 ) this.device.queue.writeBuffer( this.tileList, first * TileBytes, words.buffer, 0, count * TileBytes );
		this._farCount += count;

		return { view, shadowCasters, shadowBoundsMin: [ ...listing.boundsMin ], shadowBoundsMax: [ ...listing.boundsMax ], shadows: listing.shadows };

	}

	dispose() {

		this.tileList.destroy();

	}

}
