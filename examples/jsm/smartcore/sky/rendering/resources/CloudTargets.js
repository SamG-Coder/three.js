/**
 * The off-screen images the main cloud layer is rendered into (format described in
 * `shaders/include/cloud_output.wgsl`). There are two, used alternately: each frame is drawn
 * into one while the other still holds the previous frame, which the path tracer averages with.
 */
export class CloudTargets {

	/** HDR, because cloud next to the sun is far brighter than white. */
	static ImageFormat = 'rgba16float';

	static Count = 2;

	/**
	 * @param {GPUDevice} device
	 * @param {{width: number, height: number}} extent
	 */
	constructor( device, extent ) {

		this._device = device;
		this._images = new Array( CloudTargets.Count );
		this._views = new Array( CloudTargets.Count );

		/** Index of the image this frame is drawn into. */
		this.currentIndex = 0;

		this._create( extent );

	}

	/** Index of the image holding the previous frame. */
	get historyIndex() {

		return 1 - this.currentIndex;

	}

	/** @type {GPUTexture} */
	get current() {

		return this._images[ this.currentIndex ];

	}

	/** @type {GPUTextureView} */
	get currentView() {

		return this._views[ this.currentIndex ];

	}

	/** @return {GPUTexture} */
	get( index ) {

		return this._images[ index ];

	}

	/** @return {GPUTextureView} */
	view( index ) {

		return this._views[ index ];

	}

	/** Call once per frame, before drawing: the previous frame's image becomes the history. */
	advance() {

		this.currentIndex = this.historyIndex;

	}

	/** Recreates the images at a new size. Both images lose their contents. */
	resize( extent ) {

		this._disposeImages();
		this._create( extent );

	}

	_create( extent ) {

		this.extent = { width: extent.width, height: extent.height };

		for ( let i = 0; i < CloudTargets.Count; i ++ ) {

			this._images[ i ] = this._device.createTexture( {
				label: `cloud target ${ i }`,
				size: [ extent.width, extent.height ],
				format: CloudTargets.ImageFormat,
				usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
			} );
			this._views[ i ] = this._images[ i ].createView();

		}

	}

	_disposeImages() {

		for ( const image of this._images ) {

			image.destroy();

		}

	}

	dispose() {

		this._disposeImages();

	}

}
