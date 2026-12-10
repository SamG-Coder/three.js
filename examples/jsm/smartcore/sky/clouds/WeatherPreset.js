/**
 * A named sky. The WeatherSystem blends smoothly from whatever the sky looks like
 * now to the chosen preset, so switching never pops.
 */
export class WeatherPreset {

	/**
	 * @param {string} name - Display name; also accepted by the `weather` option.
	 * @param {number} coverage - Fraction of sky covered by the main layer, 0 to 1.
	 * @param {number} cloudType - 0 = thin flat sheets, 1 = tall cumulus.
	 * @param {number} density - Extinction per metre at full density.
	 * @param {number} windSpeed - Metres per second.
	 * @param {number} windDirectionDegrees - Direction the clouds travel towards (0 = east, 90 = south).
	 * @param {number} cirrusAmount - Fibrous high cloud, 0 to 1.
	 * @param {number} rippleAmount - Rippled high cloud, 0 to 1.
	 */
	constructor( name, coverage, cloudType, density, windSpeed, windDirectionDegrees, cirrusAmount, rippleAmount ) {

		this.name = name;
		this.coverage = coverage;
		this.cloudType = cloudType;
		this.density = density;
		this.windSpeed = windSpeed;
		this.windDirectionDegrees = windDirectionDegrees;
		this.cirrusAmount = cirrusAmount;
		this.rippleAmount = rippleAmount;
		Object.freeze( this );

	}

	/** Deep blue sky with a few small puffs and wisps. */
	static Clear = new WeatherPreset( 'Clear', 0.16, 0.10, 0.009, 8, 20, 0.30, 0.00 );

	/** Scattered fair-weather cumulus with plenty of blue between them. */
	static Scattered = new WeatherPreset( 'Scattered', 0.38, 0.30, 0.010, 11, 25, 0.25, 0.15 );

	/** Broken altocumulus and cumulus clumps with a mackerel sky above: the reference photos. */
	static Broken = new WeatherPreset( 'Broken', 0.58, 0.20, 0.010, 14, 30, 0.30, 0.25 );

	/** Nearly continuous lumpy deck with a few gaps. */
	static Overcast = new WeatherPreset( 'Overcast', 0.92, 0.35, 0.012, 16, 40, 0.10, 0.15 );

	/** Fewer but taller, denser cumulus. */
	static Towering = new WeatherPreset( 'Towering', 0.42, 0.85, 0.020, 9, 15, 0.15, 0.00 );

	/** Presets in the order they are bound to the number keys. */
	static All = Object.freeze( [ WeatherPreset.Clear, WeatherPreset.Scattered, WeatherPreset.Broken, WeatherPreset.Overcast, WeatherPreset.Towering ] );

	/**
	 * @param {string} name - Upper or lower case.
	 * @return {?WeatherPreset}
	 */
	static find( name ) {

		for ( const preset of WeatherPreset.All ) {

			if ( preset.name.toLowerCase() === String( name ).toLowerCase() ) {

				return preset;

			}

		}

		return null;

	}

}
