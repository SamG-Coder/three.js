/**
 * The first-person camera in parts: mouse look, walking, flying, key bindings
 * (SmartEngine Scene/FirstPerson). What is walked on is a ground: anything with `heightAt( x, z )`.
 */

/** What is asked of the camera in one frame: how far the mouse travelled, which way to go, and how. */
function noInput() {

	return { look: [ 0, 0 ], move: [ 0, 0 ], rise: 0, fast: false, crouch: false, jump: false, speedSteps: 0 };

}

/** Turning the view with the mouse: the camera follows where the view is heading, a moment behind. */
export class MouseLook {

	static SteepestPitch = Math.PI / 2;

	constructor() {

		/** Radians for each pixel the mouse travels. */
		this.sensitivity = 0.0022;

		/** How long the camera takes to follow (s); 0 for at once. */
		this.smoothing = 0.025;

		// Where the view is heading; the camera follows.
		this._yaw = 0;
		this._pitch = 0;

	}

	adopt( camera ) {

		this._yaw = camera.yaw;
		this._pitch = camera.pitch;

	}

	turn( right, up = 0 ) {

		this._yaw += right;
		this._pitch = Math.min( Math.max( this._pitch + up, - MouseLook.SteepestPitch ), MouseLook.SteepestPitch );

	}

	step( camera, travel, seconds ) {

		this.turn( travel[ 0 ] * this.sensitivity, - travel[ 1 ] * this.sensitivity );
		const follow = this.smoothing <= 0 ? 1 : 1 - Math.exp( - seconds / this.smoothing );
		camera.yaw += ( this._yaw - camera.yaw ) * follow;
		camera.pitch += ( this._pitch - camera.pitch ) * follow;

	}

}

/** Every number of walking (m, m/s, s). */
export class WalkSettings {

	constructor() {

		this.eyeHeight = 1.6;
		this.crouchHeight = 0.85;
		this.walkSpeed = 1.6;
		this.runSpeed = 5.5;
		this.crouchSpeed = 0.9;
		this.grip = 10;
		this.airGrip = 1.5;
		this.jumpHeight = 0.45;
		this.gravity = 9.81;
		this.stepHeight = 0.35;
		this.stepTime = 0.10;
		this.crouchTime = 0.12;
		this.bob = 0.010;
		this.sway = 0.003;
		this.stride = 0.72;
		this.slopeSlows = 2.0;
		this.downhillSlows = 1.5;
		this.radius = 0.22;
		this.headRoom = 0.12;

	}

}

/** On foot: the walker keeps to the ground, takes steps, jumps and falls; the camera is the walker's eyes. */
export class WalkMotion {

	constructor( ground, settings = new WalkSettings() ) {

		this.ground = ground;
		this.settings = settings;

		// Where the walker is. The camera is not the walker: it is the walker's eyes, which bob and
		// sway about this spot without the walker going anywhere.
		this._spot = [ 0, 0 ];        // over the ground (x, z)
		this._velocity = [ 0, 0 ];    // over the ground (m/s)
		this._feet = 0;               // height of the feet (m)
		this._eyesBehind = 0;         // how far the eyes have still to go to catch up with a step the feet took (m)
		this._pace = 1;               // the share of its level pace the ground lets the walker keep: less on a slope
		this._fallSpeed = 0;          // upwards positive (m/s)
		this._onGround = false;
		this._eyeHeight = 0;          // above the feet, as it is now
		this._stride = 0;             // how far through a pair of steps, 0 to 1
		this._bobbing = 0;            // how much of the bob is showing, 0 to 1
		this._jumpHeld = false;

	}

	get onGround() {

		return this._onGround;

	}

	enter( camera ) {

		const eye = camera.position;
		const s = this.settings;
		const height = this.ground.heightAt( eye[ 0 ], eye[ 2 ] );

		// The camera is taken to be at eye level. If that puts the feet in the air, they fall;
		// if it is lower than a standing person's eyes, the walker straightens up from there.
		this._spot = [ eye[ 0 ], eye[ 2 ] ];
		this._feet = Math.max( eye[ 1 ] - s.eyeHeight, height );
		this._eyeHeight = eye[ 1 ] - this._feet;
		this._onGround = this._feet - height < 1e-3;
		this._velocity = [ 0, 0 ];
		this._fallSpeed = 0;
		this._eyesBehind = 0;
		this._pace = 1;
		this._stride = 0;
		this._bobbing = 0;
		this._jumpHeld = false;

	}

	step( camera, input, seconds ) {

		const s = this.settings;
		const ground = this.ground;
		const forward = [ Math.sin( camera.yaw ), - Math.cos( camera.yaw ) ];
		const right = [ Math.cos( camera.yaw ), Math.sin( camera.yaw ) ];

		// Speed: towards what is asked for, quickly on the ground, hardly at all in the air.
		let wish = [ right[ 0 ] * input.move[ 0 ] + forward[ 0 ] * input.move[ 1 ], right[ 1 ] * input.move[ 0 ] + forward[ 1 ] * input.move[ 1 ] ];
		const wishLength = Math.hypot( wish[ 0 ], wish[ 1 ] );
		if ( wishLength > 1 ) wish = [ wish[ 0 ] / wishLength, wish[ 1 ] / wishLength ];

		// How steeply the ground rises the way the walker wants to go: a slope slows the pace.
		let slope = 0;

		if ( this._onGround && wishLength * wishLength > 1e-6 ) {

			const Ahead = 0.12;
			const wayX = wish[ 0 ] / Math.hypot( wish[ 0 ], wish[ 1 ] ) * Ahead, wayZ = wish[ 1 ] / Math.hypot( wish[ 0 ], wish[ 1 ] ) * Ahead;
			slope = Math.min( Math.max( ( ground.heightAt( this._spot[ 0 ] + wayX, this._spot[ 1 ] + wayZ ) - ground.heightAt( this._spot[ 0 ] - wayX, this._spot[ 1 ] - wayZ ) ) / ( 2 * Ahead ), - 1 ), 1 );

		}

		const slowed = 1 / ( 1 + ( slope > 0 ? s.slopeSlows : s.downhillSlows ) * Math.abs( slope ) );
		this._pace += ( slowed - this._pace ) * ( 1 - Math.exp( - seconds * 6 ) );

		const crouching = input.crouch && this._onGround;
		const speed = ( crouching ? s.crouchSpeed : input.fast ? s.runSpeed : s.walkSpeed ) * this._pace;
		const grip = this._onGround ? s.grip : s.airGrip;
		const taken = 1 - Math.exp( - seconds * grip );
		this._velocity[ 0 ] += ( wish[ 0 ] * speed - this._velocity[ 0 ] ) * taken;
		this._velocity[ 1 ] += ( wish[ 1 ] * speed - this._velocity[ 1 ] ) * taken;

		// Over the ground. (Nothing solid stands on the land to be in the way.)
		this._spot[ 0 ] += this._velocity[ 0 ] * seconds;
		this._spot[ 1 ] += this._velocity[ 1 ] * seconds;
		const height = ground.heightAt( this._spot[ 0 ], this._spot[ 1 ] );

		// Feet: on the ground they follow it, taking steps in stride; off it they fall.
		const jump = input.jump && ! this._jumpHeld;
		this._jumpHeld = input.jump;

		if ( this._onGround ) {

			if ( jump ) {

				this._fallSpeed = Math.sqrt( 2 * s.gravity * s.jumpHeight );
				this._onGround = false;

			} else if ( this._feet - height > s.stepHeight ) {

				this._onGround = false; // walked off an edge

			} else {

				// The feet take the step at once - they are where the ground is - and the eyes are
				// left that far behind, to glide after them.
				this._eyesBehind = Math.min( Math.max( this._eyesBehind + this._feet - height, - s.stepHeight ), s.stepHeight );
				this._feet = height;

			}

		}

		if ( ! this._onGround ) {

			this._fallSpeed -= s.gravity * seconds;
			this._feet += this._fallSpeed * seconds;

			if ( this._feet <= height ) {

				this._feet = height;
				this._fallSpeed = 0;
				this._onGround = true;

			}

		}

		// Eyes: lower when crouching; and catching up with whatever step the feet have taken.
		const eyeTarget = crouching ? s.crouchHeight : s.eyeHeight;
		this._eyeHeight += ( eyeTarget - this._eyeHeight ) * ( 1 - Math.exp( - seconds / s.crouchTime ) );
		this._eyesBehind *= Math.exp( - seconds / s.stepTime );

		// Head: up and down once a step, side to side once a pair of steps, while walking.
		const pace = Math.hypot( this._velocity[ 0 ], this._velocity[ 1 ] );
		const walking = this._onGround ? Math.min( Math.max( pace / ( s.walkSpeed * this._pace ), 0 ), 1 ) : 0;
		this._bobbing += ( walking - this._bobbing ) * ( 1 - Math.exp( - seconds * 8 ) );

		// (On a slope the steps are shorter.)
		const stride = s.stride * ( 1 + 0.35 * Math.max( pace / s.walkSpeed - 1, 0 ) ) * ( 0.25 + 0.75 * this._pace );
		this._stride = ( this._stride + pace * seconds / ( 2 * stride ) ) % 1;
		const bob = Math.abs( Math.sin( this._stride * 2 * Math.PI ) ) * s.bob * this._bobbing;
		const sway = Math.sin( this._stride * 2 * Math.PI ) * s.sway * this._bobbing;

		camera.position = [ this._spot[ 0 ] + right[ 0 ] * sway, this._feet + this._eyesBehind + this._eyeHeight - bob, this._spot[ 1 ] + right[ 1 ] * sway ];

	}

}

/** Every number of flying. */
export class FlySettings {

	constructor() {

		this.speed = 4;
		this.fastFactor = 6;
		this.slowFactor = 0.2;
		this.speedStep = 1.25;
		this.slowestSpeed = 0.05;
		this.fastestSpeed = 400;
		this.grip = 8;
		this.clearance = 0.03;

	}

}

/** In flight: wherever it is steered, over the ground. */
export class FlyMotion {

	constructor( ground, settings = new FlySettings() ) {

		this.ground = ground;
		this.settings = settings;
		this.speed = settings.speed;
		this._velocity = [ 0, 0, 0 ];

	}

	enter() {

		this._velocity = [ 0, 0, 0 ];

	}

	step( camera, input, seconds ) {

		const s = this.settings;

		if ( input.speedSteps !== 0 ) {

			this.speed = Math.min( Math.max( this.speed * Math.pow( s.speedStep, input.speedSteps ), s.slowestSpeed ), s.fastestSpeed );

		}

		const right = camera.right, forward = camera.forward;
		let wish = [
			right[ 0 ] * input.move[ 0 ] + forward[ 0 ] * input.move[ 1 ],
			right[ 1 ] * input.move[ 0 ] + forward[ 1 ] * input.move[ 1 ] + input.rise,
			right[ 2 ] * input.move[ 0 ] + forward[ 2 ] * input.move[ 1 ] ];
		const length = Math.hypot( wish[ 0 ], wish[ 1 ], wish[ 2 ] );
		if ( length > 1 ) wish = [ wish[ 0 ] / length, wish[ 1 ] / length, wish[ 2 ] / length ];

		const speed = this.speed * ( input.fast ? s.fastFactor : input.crouch ? s.slowFactor : 1 );
		const taken = 1 - Math.exp( - seconds * s.grip );
		for ( let i = 0; i < 3; i ++ ) this._velocity[ i ] += ( wish[ i ] * speed - this._velocity[ i ] ) * taken;

		const at = camera.position;
		const position = [ at[ 0 ] + this._velocity[ 0 ] * seconds, at[ 1 ] + this._velocity[ 1 ] * seconds, at[ 2 ] + this._velocity[ 2 ] * seconds ];
		const floor = this.ground.heightAt( position[ 0 ], position[ 2 ] ) + s.clearance;
		position[ 1 ] = Math.max( position[ 1 ], floor );
		camera.position = position;

	}

}

export const CameraMode = { Walk: 0, Fly: 1 };

/** A camera seen through someone's eyes: turned with the mouse, moved on foot or in flight. */
export class FirstPersonCamera {

	constructor( camera, ground, mode = CameraMode.Walk ) {

		this.camera = camera;
		this.look = new MouseLook();
		this.walk = new WalkMotion( ground );
		this.fly = new FlyMotion( ground );
		this._mode = mode;
		this.adopt();

	}

	get mode() {

		return this._mode;

	}

	set mode( value ) {

		if ( value !== this._mode ) {

			this._mode = value;
			this._motion.enter( this.camera );

		}

	}

	toggleFly() {

		this.mode = this._mode === CameraMode.Fly ? CameraMode.Walk : CameraMode.Fly;

	}

	/** Takes the camera as it is now: after it has been put somewhere by hand. */
	adopt() {

		this.look.adopt( this.camera );
		this._motion.enter( this.camera );

	}

	update( input, seconds ) {

		this.look.step( this.camera, input.look, seconds );
		this._motion.step( this.camera, input, seconds );

	}

	get _motion() {

		return this._mode === CameraMode.Fly ? this.fly : this.walk;

	}

}

/**
 * Reads what is asked of the camera from the keyboard and the mouse of a page: a click on the
 * canvas gives the mouse to the camera (the pointer is locked; Esc gives it back), or the right
 * button is held. W A S D, Shift, Ctrl, Space, E and Q as in the original.
 */
export class CameraInputReader {

	constructor( element ) {

		this.element = element;
		this._keys = new Set();
		this._travel = [ 0, 0 ];
		this._scrolled = 0;
		this._held = false;

		/** False to leave the mouse alone on a click. */
		this.captureOnClick = true;

		element.addEventListener( 'mousedown', event => {

			if ( event.button === 0 && this.captureOnClick && ! this.captured ) Promise.resolve( element.requestPointerLock() ).catch( () => {} );   // (where the page may not have the pointer, the right button still looks)
			if ( event.button === 2 ) this._held = true;

		} );
		element.addEventListener( 'contextmenu', event => event.preventDefault() );
		window.addEventListener( 'mouseup', event => {

			if ( event.button === 2 ) this._held = false;

		} );
		window.addEventListener( 'mousemove', event => {

			if ( this.captured || this._held ) {

				this._travel[ 0 ] += event.movementX;
				this._travel[ 1 ] += event.movementY;

			}

		} );
		element.addEventListener( 'wheel', event => {

			this._scrolled -= Math.sign( event.deltaY );
			event.preventDefault();

		}, { passive: false } );
		window.addEventListener( 'keydown', event => this._keys.add( event.code ) );
		window.addEventListener( 'keyup', event => this._keys.delete( event.code ) );
		window.addEventListener( 'blur', () => this._keys.clear() );

	}

	/** True while the mouse is the camera's. */
	get captured() {

		return document.pointerLockElement === this.element;

	}

	isKeyPressed( code ) {

		return this._keys.has( code );

	}

	read() {

		const input = noInput();
		input.look = this._travel;
		this._travel = [ 0, 0 ];
		input.speedSteps = this._scrolled;
		this._scrolled = 0;

		const axis = ( positive, negative ) => ( this._keys.has( positive ) ? 1 : 0 ) - ( this._keys.has( negative ) ? 1 : 0 );

		// The jump key also rises: when flying there is nothing to jump from.
		input.jump = this._keys.has( 'Space' );
		input.move = [ axis( 'KeyD', 'KeyA' ), axis( 'KeyW', 'KeyS' ) ];
		input.rise = Math.min( Math.max( axis( 'KeyE', 'KeyQ' ) + ( input.jump ? 1 : 0 ), - 1 ), 1 );
		input.fast = this._keys.has( 'ShiftLeft' );
		input.crouch = this._keys.has( 'ControlLeft' );
		return input;

	}

}
