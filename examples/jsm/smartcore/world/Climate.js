// Port of SmartWorld/Generation/Climate.cs. Floats are single precision throughout (see Noise.js).

import { Noise, clamp } from './Noise.js';

const f = Math.fround;

/**
 * The third layer: how warm and how wet it is. The world has no poles and no equator - it goes
 * on for ever every way - so warmth and rain wander over it as two broad fields of their own;
 * then the land has its say: higher is colder, far from the sea is drier, a mountain catches
 * rain and the side of a river is never short of water. What grows where follows from these two
 * numbers (BiomeMix.for).
 */
export class Climate {

	/**
	 * @param {number} seed A uint.
	 * @param {import('./WorldSettings.js').WorldSettings} settings
	 */
	constructor( seed, settings ) {

		this._seed = seed >>> 0;
		this._settings = settings;
		this._damp = f( f( 0.8 ) * settings.climateSize );

	}

	/**
	 * The two broad fields at a spot, before the land has its say: x = how warm that part of the
	 * world is, y = how damp, each about -1 to 1. (They change so slowly that whoever fills a
	 * square of the world need only ask every few metres.)
	 * @param {{x: number, y: number}} [into] Written to and given back, if given.
	 */
	wander( spotX, spotY, into = { x: 0, y: 0 } ) {

		into.x = Noise.layered( spotX, spotY, this._settings.climateSize, 3, this._seed ^ 0xC1 );
		into.y = Noise.layered( f( spotX - 5431 ), f( spotY + 8123 ), this._damp, 3, this._seed ^ 0xC2 );
		return into;

	}

	/**
	 * The climate at a spot.
	 * @param {number} wanderX The two broad fields there (wander()).
	 * @param {number} wanderY
	 * @param {number} height How high the ground is there (m).
	 * @param {number} inland How far from the sea it lies, 0 at the shore towards 1 (see Lift.inland).
	 * @param {number} mountains How much of a mountain range it is part of.
	 * @param {number} wet How near a river or a pool it is, 0 to 1.
	 * @param {{warmth: number, rain: number}} [into] Written to and given back, if given.
	 * @returns {{warmth: number, rain: number}} Its mean warmth (degrees C) and its rain (mm a year).
	 */
	at( wanderX, wanderY, height, inland, mountains, wet, into = { warmth: 0, rain: 0 } ) {

		const warmth = f( f( 13 + f( 52 * wanderX ) ) - f( this._settings.colderPerMetre * Math.max( height, 0 ) ) );
		const share = clamp( f( 0.5 + f( 1.5 * wanderY ) ), 0, 1 );
		let rain = f( 60 + f( f( 2700 * share ) * f( Math.sqrt( share ) ) ) );
		rain = f( rain * f( 1 - f( f( 0.30 ) * Noise.smooth( f( 0.35 ), f( 0.95 ), inland ) ) ) );   // drier far from the sea
		rain = f( rain + f( f( 450 * mountains ) + f( 260 * wet ) ) );                              // mountains catch it; a river's side has it
		into.warmth = warmth;
		into.rain = rain;
		return into;

	}

}
