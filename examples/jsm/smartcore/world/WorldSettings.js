// Port of SmartWorld/WorldSettings.cs.

const f = Math.fround;

/**
 * The sizes a world is made to: how far apart its seas are, how high its mountains, how thick its
 * rivers run. Every length is in metres. The defaults make a land for walking: a new biome
 * every kilometre or two, a river to cross every so often, mountains a few hundred metres high.
 * (Every length is kept as a C# float would keep it.)
 */
export class WorldSettings {

	/** @param {Partial<WorldSettings>} [values] Whatever is to differ from the defaults. */
	constructor( values = {} ) {

		/** How far it is, about, from one sea across the land to the next. */
		this.continentSize = f( values.continentSize ?? 7000 );

		/** How many of the world's cells have a sea in them, 0 to 1: with the size above, how much of the world is water. */
		this.seaShare = f( values.seaShare ?? 0.8 );

		/** How far apart ranges of mountains are, and how wide a range is. */
		this.rangeSize = f( values.rangeSize ?? 2600 );

		/** How high the highest mountains stand above the uplands they rise from. */
		this.mountainHeight = f( values.mountainHeight ?? 520 );

		/** How high the uplands in the middle of the land lie above the sea. */
		this.uplandHeight = f( values.uplandHeight ?? 110 );

		/** How deep the sea gets. */
		this.seaDepth = f( values.seaDepth ?? 45 );

		/**
		 * The spacing of the points that water is gathered at: one valley, about, to every so many metres.
		 * Rivers are these valleys once enough of them have run together.
		 */
		this.valleySpacing = f( values.valleySpacing ?? 300 );

		/** How many valleys have to run together, one after another, before the water in them is a stream; and how many make a river as large as rivers here get. */
		this.streamFrom = ( values.streamFrom ?? 3 ) | 0;
		this.riverFull = ( values.riverFull ?? 9 ) | 0;

		/** Half the width of the largest river's water. */
		this.riverHalfWidth = f( values.riverHalfWidth ?? 11 );

		/** How far it is, about, from a warm part of the world to a cold one, and from a wet part to a dry one. */
		this.climateSize = f( values.climateSize ?? 9000 );

		/** How much colder it gets for each metre climbed (degrees C): far more than on Earth, where mountains are ten times the height. */
		this.colderPerMetre = f( values.colderPerMetre ?? 0.028 );

		Object.freeze( this );

	}

}
