import { normalize } from './Numerics.js';

const DegreesToRadians = Math.PI / 180;

/**
 * The sun, positioned from the time of day, the date and the observer's latitude.
 * World axes: +X east, +Y up, -Z north.
 */
export class Sun {

	constructor() {

		/** Local solar time in hours, 0-24. 12 is solar noon. */
		this.timeOfDay = 13.2;

		/** Observer latitude in degrees, negative in the southern hemisphere. */
		this.latitude = - 36;

		/** Day of the year, 1-365. Sets how high the sun climbs. */
		this.dayOfYear = 340;

		/** Sunlight arriving at the top of the atmosphere (linear RGB, arbitrary units; see Camera.exposure). */
		this.illuminance = [ 20, 20, 20 ];

	}

	/** Unit vector pointing from the scene towards the sun. */
	get direction() {

		const declination = 23.44 * DegreesToRadians * Math.sin( 2 * Math.PI * ( 284 + this.dayOfYear ) / 365 );
		const hourAngle = ( this.timeOfDay - 12 ) * 15 * DegreesToRadians;
		const latitude = this.latitude * DegreesToRadians;

		const east = - Math.cos( declination ) * Math.sin( hourAngle );
		const north = Math.cos( latitude ) * Math.sin( declination )
			- Math.sin( latitude ) * Math.cos( declination ) * Math.cos( hourAngle );
		const up = Math.sin( latitude ) * Math.sin( declination )
			+ Math.cos( latitude ) * Math.cos( declination ) * Math.cos( hourAngle );

		return normalize( [ east, up, - north ] );

	}

	/** Moves the clock by a number of hours (may be negative), wrapping around midnight. */
	advanceHours( hours ) {

		this.timeOfDay = ( ( this.timeOfDay + hours ) % 24 + 24 ) % 24;

	}

}
