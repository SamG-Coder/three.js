/**
 * The kinds of plant and how finely each is laid out, and drawing them (Rendering/GrassLayer.cs).
 */

import { DrawBytes, NotListed } from './BladeLists.js';
import * as GrassField from './GrassField.js';

/** How each kind of plant fades out with distance in a draw. */
export const Fades = {

	/** As each kind is made to (fadeStart, fadeEnd). */
	AsMade: 0,

	/** The grass and the weeds do not fade: they are drawn as far as their tiles are listed, and end there (the far tiles go on from there); the rest as made. */
	GrassToTheEnd: 1,

	/** Nothing fades: everything is drawn at its full number (the full-detail reference). */
	None: 2,

};

/**
 * The kinds of thing that grow or lie on the ground, as far as which tiles to draw them on goes:
 * each has a list of its own, of the tiles where what covers the ground has any of it, so that a
 * kind costs nothing where there is none.
 */
export const TileGroup = {

	/** Grass, the dead grass lying in it, and weeds: wherever there is lawn. */
	Lawn: 0,

	/** Fallen leaves. */
	Leaves: 1,

	/** Bark mulch. */
	Mulch: 2,

	/** Creeping groundcover. */
	Creepers: 3,

	/** Gravel and stones. */
	Stones: 4,

};

/**
 * One kind of plant and how finely it is laid out: every tile of lawn is cut into cellsPerSide²
 * cells, and every cell has `slots` places where a blade may grow. What grows there is decided in
 * shaders/include/plants.wgsl.
 */
export class GrassLayer {

	/**
	 * @param {number} kind - One of the KIND_ values in shaders/include/layer.wgsl.
	 * @param {number} cellsPerSide - Cells along one side of a tile.
	 * @param {number} slots - Blade slots per cell at the highest level of detail.
	 * @param {number} segments - Pieces each blade is cut into along its length at the highest level of detail.
	 * @param {number} fadeStart - Distance from the camera (m) at which this kind of plant starts to thin out.
	 * @param {number} fadeEnd - Distance at which the last of it is gone and the ground has taken over its colour.
	 * @param {number} [group] - The TileGroup whose tiles it is drawn on.
	 */
	constructor( kind, cellsPerSide, slots, segments, fadeStart, fadeEnd, group = TileGroup.Lawn ) {

		Object.assign( this, { kind, cellsPerSide, slots, segments, fadeStart, fadeEnd, group } );

	}

	/** True for the kinds drawn as lumps, whose shape does not thin with distance. */
	get isStone() {

		return this.kind === 6 || this.kind === 7;

	}

	get cellSize() {

		return GrassField.TileSize / this.cellsPerSide;

	}

	/** Every level of detail has half the blades of the one before it. */
	slotsAt( level ) {

		return Math.max( this.slots >>> level, 1 );

	}

	/** Distant blades are also cut into fewer pieces, down to two. */
	segmentsAt( level ) {

		if ( this.isStone ) return this.segments;

		// (Over the four levels the lawn is drawn with near the camera; the far tiles' levels past those have the fewest.)
		const levels = GrassField.NearLevels;
		const left = Math.max( GrassField.NearLevels - level, 0 );
		return Math.max( Math.floor( ( this.segments * left + levels - 1 ) / levels ), 2 );

	}

	/** This kind, fading as a draw has it fade. */
	fading( fades ) {

		if ( fades === Fades.None || ( fades === Fades.GrassToTheEnd && ( this.kind === 1 || this.kind === 2 ) ) ) {

			return new GrassLayer( this.kind, this.cellsPerSide, this.slots, this.segments, 1e9, 2e9, this.group );

		}

		return this;

	}

	/**
	 * How many blades one draw of this kind makes on a run of tiles at a level of detail (an estimate of what it costs).
	 *
	 * @param {number} span - Tiles of lawn along a side of each entry (GrassField.collectFarTile).
	 */
	instances( level, tiles, span = 1 ) {

		const stride = this.strideAt( level, span );
		const perSide = Math.max( Math.floor( this.cellsPerSide * span / stride ), 1 );
		return tiles * perSide * perSide * this.slotsAt( level );

	}

	/**
	 * Only one cell in stride x stride is drawn at a level (far off, where the far tiles' pictures
	 * need no more): as many as the level asks, or fewer, so that the stride divides the cells
	 * along an entry's side.
	 */
	strideAt( level, span = 1 ) {

		let stride = GrassField.strideAt( level );
		while ( stride > 1 && this.cellsPerSide * span % stride !== 0 ) stride /= 2;
		return stride;

	}

}

/**
 * Dead grass lying on the ground: many short strands, 4 cm cells. A strand is a millimetre or two
 * wide, so a few metres away it is far smaller than a pixel and no longer worth drawing.
 */
GrassLayer.Thatch = new GrassLayer( 0, 10, 64, 3, 3, 6 );

/** Grass in tufts: one tuft per 5 cm cell, each with up to 96 blades. */
GrassLayer.Tufts = new GrassLayer( 1, 8, 96, 5, GrassField.ThinningStart, GrassField.DrawDistance );

/** Broad-leaved weeds: at most one rosette per 20 cm cell. */
GrassLayer.Weeds = new GrassLayer( 2, 2, 12, 8, GrassField.ThinningStart, GrassField.DrawDistance );

/** Fallen leaves. (The fade mirrors LEAVES_FADE_ in include/ground.wgsl, where the ground takes over their colour.) */
GrassLayer.Leaves = new GrassLayer( 3, 2, 10, 4, 10, 22, TileGroup.Leaves );

/** Chips of bark and bits of twig. (Mirrors MULCH_FADE_.) */
GrassLayer.Mulch = new GrassLayer( 4, 10, 6, 2, 5, 10, TileGroup.Mulch );

/** Creeping groundcover and its flowers. (Mirrors CREEPERS_FADE_.) */
GrassLayer.Creepers = new GrassLayer( 5, 8, 24, 3, 8, 18, TileGroup.Creepers );

/** Small stones: lumps, not ribbons - 27 vertices each, as 13 "segments". (Mirrors GRAVEL_FADE_.) */
GrassLayer.Gravel = new GrassLayer( 6, 16, 3, 13, 4, 9, TileGroup.Stones );

/** Stones of a few centimetres. (Mirrors STONES_FADE_.) */
GrassLayer.Stones = new GrassLayer( 7, 4, 6, 13, 10, 20, TileGroup.Stones );

/** Drawn in this order. */
GrassLayer.All = [ GrassLayer.Thatch, GrassLayer.Tufts, GrassLayer.Weeds, GrassLayer.Leaves, GrassLayer.Mulch, GrassLayer.Creepers, GrassLayer.Gravel, GrassLayer.Stones ];

/** Push constants of the blade vertex shaders: which blades one draw call makes. Mirrors LayerConstants in shaders/include/layer.wgsl. */
const constants = new ArrayBuffer( 68 );
const constantsU32 = new Uint32Array( constants );
const constantsF32 = new Float32Array( constants );

/**
 * Lists the draws that draw every kind of plant on the given runs of tiles (one run per group and
 * level of detail): each with its layer's constants kept among the frame's push constants, and -
 * where the blades that are there are listed before they are drawn (BladeLists), and there is room - its places there.
 *
 * @param {PushConstants} push
 * @param {Array<{first: number, count: number, span: number}>} runs
 * @param {number} minWidth - Blades are drawn at least this many metres wide.
 * @param {number} [fades]
 * @param {?BladeLists} [lists] - Null to draw every draw as the original does.
 * @return {Array<{layer: number, vertices: number, instances: number, listed: ?Object}>}
 */
export function planAll( push, runs, minWidth, fades = Fades.AsMade, lists = null ) {

	const draws = [];

	for ( const made of GrassLayer.All ) {

		const layer = made.fading( fades );

		for ( let level = 0; level < GrassField.Levels; level ++ ) {

			// Levels of detail that lie wholly beyond where this kind of plant ends are skipped.
			const run = runs[ layer.group * GrassField.Levels + level ];
			if ( run.count === 0 || GrassField.levelStart( level ) >= layer.fadeEnd ) continue;

			const slots = layer.slotsAt( level );
			const segments = layer.segmentsAt( level );
			constantsU32[ 0 ] = layer.kind;
			constantsU32[ 1 ] = layer.cellsPerSide;
			constantsU32[ 2 ] = slots;
			constantsU32[ 3 ] = layer.slots;
			constantsU32[ 4 ] = segments;
			constantsU32[ 5 ] = run.first;
			constantsF32[ 6 ] = layer.cellSize;
			constantsF32[ 7 ] = minWidth;
			constantsF32[ 8 ] = layer.fadeStart;
			constantsF32[ 9 ] = layer.fadeEnd;
			constantsU32[ 10 ] = layer.strideAt( level, run.span );
			constantsU32[ 11 ] = run.span;

			// A blade is a triangle strip: two vertices per cut plus one at the tip.
			const vertices = 2 * segments + 1, instances = layer.instances( level, run.count, run.span );

			// (Not in the original: where the draw's blades are listed, if they are.)
			const listed = lists === null ? null : lists.add( vertices, instances );
			constantsU32[ 12 ] = listed === null ? NotListed : listed.markFirst;
			constantsU32[ 13 ] = instances;
			constantsU32[ 14 ] = listed === null ? 0 : listed.row;
			constantsU32[ 15 ] = listed === null ? NotListed : listed.listFirst;
			constantsU32[ 16 ] = listed === null ? 0 : listed.draw;
			draws.push( { layer: push.push( constantsU32 ), vertices, instances, listed } );

		}

	}

	return draws;

}

/**
 * Draws the draws `planAll` listed, in the pass that is open: those whose blades were listed with
 * one pipeline, an instance to each blade there is; the others with the other, an instance to
 * each slot, as the original draws them.
 *
 * @param {GPURenderPassEncoder} pass
 * @param {GPUBindGroup} frameGroup - Group 0: the frame's uniforms, and the push constants at a dynamic offset.
 * @param {Array<Object>} draws
 * @param {GPURenderPipeline} direct - Draws every slot (the original's vertex shader).
 * @param {?GPURenderPipeline} grown - Draws the blades listed.
 * @param {?BladeLists} lists
 */
export function drawAll( pass, frameGroup, draws, direct, grown = null, lists = null ) {

	let bound = null;

	for ( const draw of draws ) {

		const pipeline = draw.listed === null ? direct : grown;
		if ( pipeline === null ) continue;   // (not made yet: see the passes)

		if ( pipeline !== bound ) {

			pass.setPipeline( pipeline );
			bound = pipeline;

		}

		pass.setBindGroup( 0, frameGroup, [ draw.layer ] );

		if ( draw.listed === null ) {

			pass.draw( draw.vertices, draw.instances, 0, 0 );

		} else {

			pass.drawIndirect( lists.draws, draw.listed.draw * DrawBytes );

		}

	}

}

/**
 * About how many blades drawing a far tile's lists makes (GrassField.placeFarTile), once for the
 * picture and once for its shadows: what they cost.
 */
export function farInstances( lists ) {

	let sum = 0;

	for ( const layer of GrassLayer.All ) {

		const fading = layer.fading( Fades.GrassToTheEnd );

		for ( let level = 0; level < GrassField.Levels; level ++ ) {

			if ( GrassField.levelStart( level ) >= fading.fadeEnd ) continue;

			const at = layer.group * GrassField.Levels + level;
			sum += layer.instances( level, lists.view[ at ].count, lists.view[ at ].span ) + layer.instances( level, lists.shadowCasters[ at ].count, lists.shadowCasters[ at ].span );

		}

	}

	return sum;

}
