/**
 * The lawn's state: its settings, the presets, and the blend between them
 * (Lawn/LawnSettings.cs, LawnPreset.cs, LawnSystem.cs).
 */

/**
 * The state of the lawn that is being drawn right now. The LawnSystem moves these values towards
 * the chosen LawnPreset; the renderer only reads them.
 */
export class LawnSettings {

	constructor() {

		/** Share of the grass that is alive, 0 to 1. */
		this.vitality = 0;

		/** Share of the ground that has a plant on it, 0 to 1. */
		this.cover = 0;

		/** How unevenly vitality and cover are spread, 0 to 1. */
		this.patchiness = 0;

		/** Length of a full-grown blade in metres. */
		this.bladeLength = 0;

		/** Dead grass lying on the soil, 0 to 1. */
		this.thatch = 0;

		/** Broad-leaved weeds, 0 to 1. */
		this.weeds = 0;

		/**
		 * Metres of ground one repeat of the lawn map covers: the lawn's pattern of patches comes
		 * round again after this distance. A whole number of tiles (see GrassField).
		 */
		this.mapTile = 25.6;

	}

}

/**
 * A named state of the lawn. The LawnSystem blends smoothly from whatever the lawn looks like now
 * to the chosen preset, so switching never pops.
 */
export class LawnPreset {

	/**
	 * @param {string} name - Display name; also accepted by the `lawn` option.
	 * @param {number} vitality - Share of the grass that is alive, 0 to 1. The rest is dead and straw-coloured.
	 * @param {number} cover - Share of the ground that has a plant on it, 0 to 1.
	 * @param {number} patchiness - How unevenly both are spread: 0 = the same everywhere, 1 = lush patches next to dead ones.
	 * @param {number} bladeLength - Length of a full-grown blade in metres.
	 * @param {number} thatch - Dead grass lying on the soil, 0 = none to 1 = a thick mat.
	 * @param {number} weeds - Broad-leaved weeds, 0 = none to 1 = as many as there is room for.
	 */
	constructor( name, vitality, cover, patchiness, bladeLength, thatch, weeds ) {

		Object.assign( this, { name, vitality, cover, patchiness, bladeLength, thatch, weeds } );

	}

	static find( name ) {

		return LawnPreset.All.find( preset => preset.name.toLowerCase() === String( name ).toLowerCase() ) ?? null;

	}

}

/** A lawn at the end of a dry summer: a mat of straw with scattered green tufts. The reference photos. */
LawnPreset.Parched = new LawnPreset( 'Parched', 0.60, 0.80, 0.75, 0.045, 0.90, 0.45 );

/** Half recovered: green patches spreading through the straw. */
LawnPreset.Patchy = new LawnPreset( 'Patchy', 0.62, 0.62, 0.90, 0.080, 0.70, 0.50 );

/** A healthy, recently mown lawn. */
LawnPreset.Mown = new LawnPreset( 'Mown', 1.00, 1.00, 0.15, 0.055, 0.10, 0.08 );

/** Left to grow: long grass, lush and full of weeds. */
LawnPreset.Meadow = new LawnPreset( 'Meadow', 0.95, 0.95, 0.35, 0.200, 0.25, 0.80 );

/** Worn to the soil, with a few survivors. */
LawnPreset.Bare = new LawnPreset( 'Bare', 0.30, 0.10, 0.60, 0.060, 0.30, 0.15 );

/** Presets in the order they are bound to the function keys. */
LawnPreset.All = [ LawnPreset.Parched, LawnPreset.Patchy, LawnPreset.Mown, LawnPreset.Meadow, LawnPreset.Bare ];

const Values = [ 'vitality', 'cover', 'patchiness', 'bladeLength', 'thatch', 'weeds' ];

/** Real seconds a preset change takes. */
const TransitionSeconds = 8;

/**
 * Makes the lawn change over time: eases the rendered settings towards the target preset, so a
 * parched lawn greens up (or a green one dries out) in front of the camera instead of being
 * swapped for another.
 */
export class LawnSystem {

	constructor( initial ) {

		this.settings = new LawnSettings();
		this.target = initial;
		this._from = valuesOf( initial );
		this._to = valuesOf( initial );
		this._transitionElapsed = TransitionSeconds;
		Object.assign( this.settings, this._to );

	}

	/** Starts a smooth change to another preset, from whatever the lawn looks like now. */
	transitionTo( preset ) {

		this.target = preset;
		this._from = valuesOf( this.settings );
		this._to = valuesOf( preset );
		this._transitionElapsed = 0;

	}

	/**
	 * @param {number} realSeconds - Wall-clock time since the last update.
	 */
	update( realSeconds ) {

		if ( this._transitionElapsed >= TransitionSeconds ) return;

		this._transitionElapsed = Math.min( this._transitionElapsed + realSeconds, TransitionSeconds );
		const t = this._transitionElapsed / TransitionSeconds;
		const eased = t * t * ( 3 - 2 * t ); // ease in and out
		for ( const name of Values ) this.settings[ name ] = this._from[ name ] + ( this._to[ name ] - this._from[ name ] ) * eased;

	}

}

function valuesOf( source ) {

	const values = {};
	for ( const name of Values ) values[ name ] = source[ name ];
	return values;

}
