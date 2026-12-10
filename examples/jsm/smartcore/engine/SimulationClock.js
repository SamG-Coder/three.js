/**
 * Converts real frame time into simulation time, which can run faster or slower than real time
 * (slow things such as drifting clouds are easier to read sped up) and can be paused.
 */
export class SimulationClock {

	static MinTimeScale = 0.25;
	static MaxTimeScale = 512;

	constructor() {

		this._timeScale = 1;

		this.paused = false;

		/** Total simulation seconds elapsed. */
		this.time = 0;

	}

	/** Simulation seconds per real second. */
	get timeScale() {

		return this._timeScale;

	}

	set timeScale( value ) {

		this._timeScale = Math.min( Math.max( value, SimulationClock.MinTimeScale ), SimulationClock.MaxTimeScale );

	}

	/** Advances the clock and returns the simulation seconds that passed (0 while paused). */
	advance( realSeconds ) {

		const delta = this.paused ? 0 : realSeconds * this.timeScale;
		this.time += delta;
		return delta;

	}

}
