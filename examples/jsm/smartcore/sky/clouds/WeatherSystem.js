import { CloudSettings } from './CloudSettings.js';

/** Real seconds a preset change takes. */
const TransitionSeconds = 10;

/** How fast the cloud shapes churn vertically, metres per second. */
const ShapeEvolutionSpeed = 0.7;

/** How fast the fine wisps rise through the clouds, metres per second. */
const DetailRiseSpeed = 1.6;

const DegreesToRadians = Math.PI / 180;

const direction = angle => [ Math.cos( angle ), Math.sin( angle ) ];

const wrap = ( value, period ) => value - period * Math.floor( value / period );

/** MathF.IEEERemainder: x - y * (x / y rounded to the nearest whole number, halves to the even one). */
function ieeeRemainder( x, y ) {

	const quotient = x / y;
	let nearest = Math.round( quotient );
	if ( Math.abs( quotient - Math.trunc( quotient ) ) === 0.5 && nearest % 2 !== 0 ) nearest -= 1;
	return x - y * nearest;

}

const lerp = ( a, b, t ) => a * ( 1 - t ) + b * t;   // (float.Lerp)

/** The settings a preset drives, as plain numbers that can be blended. */
const WeatherValues = {

	/** @param {WeatherPreset} preset */
	fromPreset: preset => ( {
		coverage: preset.coverage, cloudType: preset.cloudType, density: preset.density, windSpeed: preset.windSpeed,
		windDirection: preset.windDirectionDegrees * DegreesToRadians, cirrusAmount: preset.cirrusAmount, rippleAmount: preset.rippleAmount,
	} ),

	/** @param {CloudSettings} settings */
	fromSettings: settings => ( {
		coverage: settings.coverage, cloudType: settings.cloudType, density: settings.density, windSpeed: settings.windSpeed,
		windDirection: settings.windDirection, cirrusAmount: settings.cirrusAmount, rippleAmount: settings.rippleAmount,
	} ),

	lerp: ( a, b, t ) => ( {
		coverage: lerp( a.coverage, b.coverage, t ),
		cloudType: lerp( a.cloudType, b.cloudType, t ),
		density: lerp( a.density, b.density, t ),
		windSpeed: lerp( a.windSpeed, b.windSpeed, t ),
		windDirection: a.windDirection + ieeeRemainder( b.windDirection - a.windDirection, 2 * Math.PI ) * t, // shortest way round
		cirrusAmount: lerp( a.cirrusAmount, b.cirrusAmount, t ),
		rippleAmount: lerp( a.rippleAmount, b.rippleAmount, t ),
	} ),

	applyTo: ( values, settings ) => {

		settings.coverage = values.coverage;
		settings.cloudType = values.cloudType;
		settings.density = values.density;
		settings.windSpeed = values.windSpeed;
		settings.windDirection = values.windDirection;
		settings.cirrusAmount = values.cirrusAmount;
		settings.rippleAmount = values.rippleAmount;

	},

};

/**
 * Makes the sky dynamic. Each update it:
 *  - eases the rendered `settings` towards the `target` preset, and
 *  - moves every noise field by the wind. The fields move at slightly different velocities,
 *    so clouds do not just slide across the sky: they build, change shape and dissolve.
 *
 * The drifts are positions (integrated velocity), so changing the wind never makes clouds jump.
 */
export class WeatherSystem {

	/** @param {WeatherPreset} initial */
	constructor( initial ) {

		/** @type {CloudSettings} */
		this.settings = new CloudSettings();

		/** @type {WeatherPreset} */
		this.target = initial;

		this._from = this._to = WeatherValues.fromPreset( initial );
		this._transitionElapsed = TransitionSeconds;

		/** Offset of the shape noise in metres. */
		this.shapeDrift = [ 0, 0, 0 ];

		/** Offset of the detail noise in metres. */
		this.detailDrift = [ 0, 0, 0 ];

		/** Offsets of the two coverage fields, in weather-map tiles. */
		this.coverageDriftA = [ 0, 0 ];

		/** Offsets of the two coverage fields, in weather-map tiles. */
		this.coverageDriftB = [ 0, 0 ];

		/** Offset of the high cloud layer in metres. */
		this.highDrift = [ 0, 0 ];

		/** How far the main cloud layer was carried by the wind during the last update, in metres. */
		this.lastCloudMotion = [ 0, 0, 0 ];

		WeatherValues.applyTo( this._to, this.settings );

	}

	/** Starts a smooth change to another preset, from whatever the sky looks like now. */
	transitionTo( preset ) {

		this.target = preset;
		this._from = WeatherValues.fromSettings( this.settings );
		this._to = WeatherValues.fromPreset( preset );
		this._transitionElapsed = 0;

	}

	/**
	 * @param {number} realSeconds - Wall-clock time since the last update; drives preset transitions.
	 * @param {number} simulationSeconds - Simulated time since the last update; drives wind and evolution.
	 */
	update( realSeconds, simulationSeconds ) {

		this._blend( realSeconds );
		this._advect( simulationSeconds );

	}

	/**
	 * Transitions take a fixed time and then stop exactly on the target, so that a paused sky is
	 * truly unchanging (the path tracer relies on that to keep refining its image).
	 */
	_blend( realSeconds ) {

		if ( this._transitionElapsed >= TransitionSeconds ) {

			return;

		}

		this._transitionElapsed = Math.min( this._transitionElapsed + realSeconds, TransitionSeconds );
		const t = this._transitionElapsed / TransitionSeconds;
		WeatherValues.applyTo( WeatherValues.lerp( this._from, this._to, t * t * ( 3 - 2 * t ) ), this.settings ); // ease in and out

	}

	_advect( seconds ) {

		const s = this.settings;
		const [ dx, dy ] = direction( s.windDirection );
		const wind = [ dx * s.windSpeed, dy * s.windSpeed ];
		this.lastCloudMotion = [ wind[ 0 ] * seconds, 0, wind[ 1 ] * seconds ];

		// Noise is sampled at (position + drift), so moving the clouds downwind means moving the drift upwind.
		const shapeStep = [ - wind[ 0 ] * seconds, - wind[ 1 ] * seconds ];
		const shapeDrift = [ this.shapeDrift[ 0 ] + shapeStep[ 0 ], this.shapeDrift[ 1 ] - ShapeEvolutionSpeed * seconds, this.shapeDrift[ 2 ] + shapeStep[ 1 ] ];

		// Wisps travel a little faster than the body of the cloud and rise through it.
		const detailStep = [ shapeStep[ 0 ] * 1.25, shapeStep[ 1 ] * 1.25 ];
		const detailDrift = [ this.detailDrift[ 0 ] + detailStep[ 0 ], this.detailDrift[ 1 ] - DetailRiseSpeed * seconds, this.detailDrift[ 2 ] + detailStep[ 1 ] ];

		// Two coverage fields: one moves with the clouds, the other slower and at an angle.
		// Where they overlap clouds form; as they slide apart the clouds thin out again.
		const coverageDriftA = [ this.coverageDriftA[ 0 ] + shapeStep[ 0 ] / s.weatherTile, this.coverageDriftA[ 1 ] + shapeStep[ 1 ] / s.weatherTile ];
		const slower = direction( s.windDirection + 25 * DegreesToRadians );
		const coverageDriftB = [
			this.coverageDriftB[ 0 ] + - slower[ 0 ] * s.windSpeed * 0.7 * seconds / s.weatherTile,
			this.coverageDriftB[ 1 ] + - slower[ 1 ] * s.windSpeed * 0.7 * seconds / s.weatherTile ];

		// Winds aloft are stronger and veer with height.
		const aloft = direction( s.windDirection + 35 * DegreesToRadians );
		const highDrift = [
			this.highDrift[ 0 ] + - aloft[ 0 ] * s.windSpeed * 1.8 * seconds,
			this.highDrift[ 1 ] + - aloft[ 1 ] * s.windSpeed * 1.8 * seconds ];

		// Every field repeats, so wrapping keeps the numbers small without any visible effect.
		this.shapeDrift = shapeDrift.map( value => wrap( value, s.shapeTile ) );
		this.detailDrift = detailDrift.map( value => wrap( value, s.detailTile ) );
		this.coverageDriftA = coverageDriftA.map( value => wrap( value, 1 ) );
		this.coverageDriftB = coverageDriftB.map( value => wrap( value, 1 ) );
		this.highDrift = highDrift.map( value => wrap( value, s.highTile ) );

	}

}
