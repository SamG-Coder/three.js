// Port of SmartWorld/Maps/IWorldMap.cs (and SmartEngine/Scene/IGround.cs, which it builds on).
// Floats are single precision throughout (see Noise.js). A spot is { x, y }: x east, y south
// (the world's z) - the C#'s Vector2.

import { Biome, BiomeMix } from './Biome.js';

const f = Math.fround;

/** What the world is like at one spot. */
export class GroundPoint {

	/**
	 * @param {number} height How high the ground is (m): 0 is the level of the sea.
	 * @param {number} water The height of the water's surface, where the spot is under water - the sea, a river, a pool; otherwise negative infinity.
	 * @param {number} warmth The mean temperature (degrees C).
	 * @param {number} rain The rain in a year (mm).
	 * @param {BiomeMix} biomes What grows there.
	 * @param {number} wet How near water it is, 0 to 1: 1 at the edge of a river or a pool, nothing some tens of metres off (more beside a river than a stream).
	 */
	constructor( height = 0, water = - Infinity, warmth = 0, rain = 0, biomes = null, wet = 0 ) {

		this.height = height;
		this.water = water;

		/** (Not in the original.) The height of the surface of the water beside the spot, if there is water there or next to it: on a bank, how far below it the water lies is told from this. Otherwise negative infinity. */
		this.level = water;
		this.warmth = warmth;
		this.rain = rain;
		this.biomes = biomes;
		this.wet = wet;

	}

	/** True if the spot is under water. */
	get underWater() {

		return this.water > this.height;

	}

}

/**
 * A square of the world, worked out all at once: the ground at the points of a grid, row by row.
 * Whoever wants a piece of the world makes one of these the size and fineness they need - a few
 * centimetres between points underfoot, tens of metres for the far hills - and has a map fill it.
 */
export class WorldTile {

	/** @param {number} across Points along its side. */
	constructor( across ) {

		/** Points along its side. */
		this.across = across;

		/** The corner with the least x and z (m), and the distance from point to point. */
		this.origin = { x: 0, y: 0 };
		this.spacing = 1;

		/** The ground's height at each point (m). */
		this.height = new Float32Array( across * across );

		/** The water's surface at each point (m); negative infinity where there is none. */
		this.water = new Float32Array( across * across );

		/** (Not in the original.) The surface of the water at or beside each point (m), on its banks too; negative infinity where there is none near. */
		this.level = new Float32Array( across * across ).fill( - Infinity );

		/** What grows at each point: the number of the biome that prevails (Biome.All), of the one it is passing into, and how much of that there is (0 to 127: 0 to a half). */
		this.biome = new Uint8Array( across * across );
		this.other = new Uint8Array( across * across );
		this.otherShare = new Uint8Array( across * across );

		/** How near water each point is, 0 (dry) to 255 (at the water's edge). */
		this.wet = new Uint8Array( across * across );

	}

	/** Where a point of the grid lies (x, z): spotX(column), spotY(row). */
	spotX( column ) {

		return f( this.origin.x + f( column * this.spacing ) );

	}

	spotY( row ) {

		return f( this.origin.y + f( row * this.spacing ) );

	}

	spot( column, row ) {

		return { x: this.spotX( column ), y: this.spotY( row ) };

	}

}

/**
 * A map: the world a game is played on, as far as anything needs to know of it - how high the
 * ground is at any spot, where there is water, what grows. There are two: a level plane (FlatMap)
 * and an endless land made from a seed (BiomeMap). A map draws nothing and keeps nothing of what
 * is built or dug: it is only the ground as it was.
 *
 * The C#'s interface IWorldMap (with IGround's heightAt), here as the class the two are made from:
 *
 *   name                 what the map is called
 *   heightAt( spot )     height of the ground (m) at a spot { x, y }
 *   at( spot )           the world at a spot: a GroundPoint
 *   fill( tile )         fills a square of the world (a WorldTile). Any square can be asked for at
 *                        any time and in any order: what a point of the world is like depends on
 *                        where it is and on nothing else.
 */
export class WorldMap {

	get name() {

		return '';

	}

	heightAt( spot ) {

		return this.at( spot ).height;

	}

	// eslint-disable-next-line no-unused-vars
	at( spot ) {

		throw new Error( 'WorldMap.at: not implemented' );

	}

	// eslint-disable-next-line no-unused-vars
	fill( tile ) {

		throw new Error( 'WorldMap.fill: not implemented' );

	}

}

/** The plain map: level ground at one height for ever, all of it lawn. */
export class FlatMap extends WorldMap {

	constructor( height = 0 ) {

		super();
		this._height = f( height );

	}

	get name() {

		return 'Flat';

	}

	heightAt() {

		return this._height;

	}

	at() {

		return new GroundPoint( this._height, - Infinity, 14, 700, new BiomeMix( Biome.Grassland, Biome.Grassland, 0 ) );

	}

	fill( tile ) {

		tile.height.fill( this._height );
		tile.water.fill( - Infinity );
		tile.level.fill( - Infinity );
		tile.biome.fill( Biome.Grassland.number );
		tile.other.fill( Biome.Grassland.number );
		tile.otherShare.fill( 0 );
		tile.wet.fill( 0 );

	}

}
