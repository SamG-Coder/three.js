/**
 * The cloud state that is rendered right now. The weather-driven values are animated by
 * WeatherSystem; the rest describe the layers and the noise that shapes them.
 * Everything is uploaded each frame, so any change is visible immediately.
 */
export class CloudSettings {

	constructor() {

		// ---- Driven by the weather ------------------------------------------------------------

		/** Fraction of the sky covered by the main cloud layer, 0 (clear) to 1 (overcast). */
		this.coverage = 0;

		/** 0 = thin flat sheets (altocumulus, stratocumulus), 1 = tall heaped cumulus. */
		this.cloudType = 0;

		/** Extinction per metre where the cloud is fully dense. Higher = more opaque, darker cores. */
		this.density = 0;

		/** Wind speed at cloud level in metres per second. */
		this.windSpeed = 0;

		/** Direction the clouds travel towards, in radians (0 = +X / east, increasing towards +Z / south). */
		this.windDirection = 0;

		/** Amount of fibrous cirrus in the high layer, 0 to 1. */
		this.cirrusAmount = 0;

		/** Amount of rippled cirrocumulus ("mackerel sky") in the high layer, 0 to 1. */
		this.rippleAmount = 0;

		// ---- Main (volumetric) layer -----------------------------------------------------------

		/** Altitude of the cloud base in metres. */
		this.baseAltitude = 3000;

		/** Highest altitude the tallest clouds can reach, in metres. */
		this.topAltitude = 4200;

		/** World size of one repeat of the shape noise in metres. Sets the size of the cloud lumps. */
		this.shapeTile = 4200;

		/** World size of one repeat of the detail noise in metres. Sets the size of the wisps and curdles. */
		this.detailTile = 600;

		/** How strongly the detail noise folds and tears the cloud shapes: 0 = smooth blobs, 1 = shredded. */
		this.erosion = 0.5;

		/** How far (metres) the detail lookup is swirled, which turns round blobs into ragged wisps. */
		this.detailDistortion = 60;

		/** World size of one repeat of the weather map in metres. */
		this.weatherTile = 60000;

		/**
		 * (Not in the original.) How closed over the sky is, 0 to 1. At 0 the layer is as the weather leaves it: fields of
		 * cloud with clear sky between, however much of it there is. At 1 there is cloud over every spot - thin and
		 * bright where there was a gap, thick and dark where there was a heap - and the air under it lies in its shade.
		 */
		this.overcast = 0;

		/**
		 * Share of the sunlight falling on a cloud that comes out of its base as soft white light: what lights the
		 * ground in a cloud's shadow, and all of it under a sky closed over. (In the original always a quarter;
		 * a thin layer lets more through.)
		 */
		this.glow = 0.25;

		// ---- High (thin) layer -----------------------------------------------------------------

		/** Altitude of the cirrus sheet in metres. */
		this.highAltitude = 8500;

		/** World size of one repeat of the high-cloud pattern in metres. */
		this.highTile = 90000;

	}

}
