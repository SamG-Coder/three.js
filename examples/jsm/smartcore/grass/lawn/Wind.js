/**
 * The wind over the lawn (Lawn/Wind.cs). Gusts are a fixed pattern that travels downwind (see
 * shaders/include/wind.wgsl); this class keeps track of how far it has travelled.
 */

const MaxSpeed = 15;

/**
 * Distance after which the gust pattern is back where it started: a multiple of both GUST_SIZE
 * and RIPPLE_SIZE in wind.wgsl, so wrapping the drift here is invisible.
 */
const PatternRepeat = 91;

const DegreesToRadians = Math.PI / 180;

export class Wind {

	static MaxSpeed = MaxSpeed;

	constructor() {

		this._speed = 2.5;
		this._drift = [ 0, 0 ];

		/** Direction the wind blows towards, in degrees (0 = east, 90 = south). */
		this.directionDegrees = 30;

		/** How much the wind varies from place to place and moment to moment, 0 = steady to 1 = gusty. */
		this.gustiness = 0.8;

	}

	/** Metres per second. A light breeze is 2 to 3; at 8 the lawn is being flattened. */
	get speed() {

		return this._speed;

	}

	set speed( value ) {

		this._speed = Math.min( Math.max( value, 0 ), MaxSpeed );

	}

	/** Unit vector the wind blows towards (x, z). */
	get direction() {

		return [ Math.cos( this.directionDegrees * DegreesToRadians ), Math.sin( this.directionDegrees * DegreesToRadians ) ];

	}

	/** How far the gust pattern has travelled, in metres (x, z). A position, so changing the wind never makes the lawn jump. */
	get drift() {

		return this._drift;

	}

	update( simulationSeconds ) {

		const direction = this.direction;
		this._drift = [
			wrap( this._drift[ 0 ] + direction[ 0 ] * this._speed * simulationSeconds ),
			wrap( this._drift[ 1 ] + direction[ 1 ] * this._speed * simulationSeconds ),
		];

	}

}

function wrap( value ) {

	return value - PatternRepeat * Math.floor( value / PatternRepeat );

}
