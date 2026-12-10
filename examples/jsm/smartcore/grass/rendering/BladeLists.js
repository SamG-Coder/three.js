/**
 * The blades that are there, listed before they are drawn (not in the original).
 *
 * A draw of blades has an instance for every slot of every cell of its tiles, and half or more of
 * the slots hold nothing: the original draws every vertex of every one of them, to nowhere. Here
 * compute passes go through a draw's slots once - grass_grow.comp grows each one's blade as the
 * vertex shaders do and marks the slots that hold one; grass_list.comp lists the marked slots in
 * the order of the slots - and the draw is then drawn indirectly, with an instance for each slot
 * listed and no other (grass_grown.vert, grass_shadow_grown.vert). The same blades are drawn in
 * the same order, so the picture is the same to the bit.
 *
 * All of a frame's draws share the buffers: the marks (a bit to a slot), the list of slots (each
 * draw a stretch of its own, as long as the draw has slots, since all of them may hold a blade),
 * and the indirect draws. A draw there is no room for is drawn as the original draws it.
 */

import { createBindGroupLayout, createShaderModule, loadShader } from '../../engine/Shaders.js';

/** Slots there is room to list in a frame unless told otherwise (four bytes each in the list: 64 MB). */
export const DefaultSlots = 1 << 24;

/** The most draws listed in a frame, and the bytes of one's arguments: vertices, instances, first vertex, first instance. */
const MostDraws = 8192;
const DrawBytes = 16;

/** Slots a workgroup goes through, the most workgroups in a row of a dispatch, and the slots to a block of marks (grass_list.comp). */
const GroupSize = 64;
const MostGroupsInRow = 16384;
const SlotsInBlock = 2048;

/** Said of a draw whose blades are not listed. */
export const NotListed = 0xFFFFFFFF;

export class BladeLists {

	/**
	 * @param {GPUDevice} device
	 * @param {GPUBindGroupLayout} lawnLayout - The layout of the lawn's resources (group 1), as the drawing shaders have it.
	 * @param {PushConstants} push - The frame's push constants: what the steps over a whole pass are told is kept there.
	 * @param {number} [slots] - Slots there is room to list in a frame.
	 * @return {Promise<BladeLists>}
	 */
	static async create( device, lawnLayout, push, slots = DefaultSlots ) {

		const lists = new BladeLists();
		lists.device = device;
		lists._push = push;
		const capacity = lists._capacity = Math.max( Math.ceil( slots / SlotsInBlock ), 1 ) * SlotsInBlock;
		const growCode = await loadShader( new URL( '../shaders/grass_grow.comp.wgsl', import.meta.url ) );
		const listCode = await loadShader( new URL( '../shaders/grass_list.comp.wgsl', import.meta.url ) );
		const growModule = await createShaderModule( device, growCode, 'grass_grow.comp' );
		const listModule = await createShaderModule( device, listCode, 'grass_list.comp' );

		/** The layout of the frame's uniforms as the compute passes take them: without the list, which they write. */
		lists.frameLayout = createBindGroupLayout( device, 0, [ growCode, listCode ] );
		const layout = createBindGroupLayout( device, 2, [ growCode, listCode ] );
		const pipelineLayout = device.createPipelineLayout( { bindGroupLayouts: [ lists.frameLayout, lawnLayout, layout ] } );
		const pipeline = ( module, entryPoint ) => device.createComputePipelineAsync( { label: entryPoint, layout: pipelineLayout, compute: { module, entryPoint } } );

		/** Resolves once the pipelines are made (in the background, with everyone else's). */
		lists.ready = Promise.all( [ pipeline( growModule, 'main' ), pipeline( listModule, 'countBlocks' ), pipeline( listModule, 'placeBlocks' ), pipeline( listModule, 'listBlades' ) ] ).then( made => {

			[ lists._grow, lists._countBlocks, lists._placeBlocks, lists._listBlades ] = made;

		} );

		const storage = ( label, size, usage = 0 ) => device.createBuffer( { label, size, usage: GPUBufferUsage.STORAGE | usage } );

		/** The marks: a bit to a slot. */
		lists._marks = storage( 'blade marks', capacity / 8, GPUBufferUsage.COPY_DST );
		lists._wordOffsets = storage( 'blade word offsets', capacity / 32 * 4 );
		lists._blockCounts = storage( 'blade block counts', capacity / SlotsInBlock * 4 );
		lists._blockOffsets = storage( 'blade block offsets', capacity / SlotsInBlock * 4 );

		/** The slots that hold a blade, each draw's in a stretch of its own, in the order of the slots. */
		lists.slots = storage( 'grown blades', capacity * 4 );

		/** The indirect draws: a draw's arguments at 16 bytes times its number. */
		lists.draws = storage( 'blade draws', MostDraws * DrawBytes, GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC );

		// What each block of marks belongs to: where its draw's stretch of the list starts, its draw's first block, its draw's number, and 1 if it is its draw's last.
		lists._blockTable = storage( 'blade block table', capacity / SlotsInBlock * 16, GPUBufferUsage.COPY_DST );
		lists._blocks = new Uint32Array( capacity / SlotsInBlock * 4 );
		lists._constants = new Uint32Array( 17 );

		lists._group = device.createBindGroup( {
			label: 'list blades', layout,
			entries: [ lists._marks, lists._wordOffsets, lists._blockCounts, lists._blockOffsets, lists.slots, lists.draws, lists._blockTable ].map( ( buffer, binding ) => ( { binding, resource: { buffer } } ) ),
		} );
		lists._arguments = new Uint32Array( MostDraws * 4 );
		lists._drawCount = 0;
		lists._slotCount = 0;
		lists._markCount = 0;
		return lists;

	}

	/** Starts a frame: no draws listed yet. */
	beginFrame() {

		this._drawCount = 0;
		this._slotCount = 0;
		this._markCount = 0;

	}

	/** How many slots this frame's listed draws have so far, and how many draws there are. */
	get slotCount() {

		return this._slotCount;

	}

	get drawCount() {

		return this._drawCount;

	}

	/**
	 * Finds a draw of blades its places, if there is room.
	 *
	 * @param {number} vertices - Vertices to a blade.
	 * @param {number} instances - How many slots the draw has.
	 * @return {?Object} Its number among the indirect draws, where its marks and its stretch of the list start, and how its slots are gone through; or null if there is no room: it is then drawn as the original draws it.
	 */
	add( vertices, instances ) {

		// (Each draw's marks start a whole number of blocks in.)
		const blocks = Math.ceil( instances / SlotsInBlock );
		if ( this._drawCount >= MostDraws || this._markCount + blocks * SlotsInBlock > this._capacity || this._slotCount + instances > this._capacity ) return null;

		const draw = this._drawCount ++;
		const markFirst = this._markCount, listFirst = this._slotCount;
		this._markCount += blocks * SlotsInBlock;

		for ( let n = 0; n < blocks; n ++ ) {

			const at = 4 * ( markFirst / SlotsInBlock + n );
			this._blocks[ at ] = listFirst;
			this._blocks[ at + 1 ] = markFirst / SlotsInBlock;
			this._blocks[ at + 2 ] = draw;
			this._blocks[ at + 3 ] = n === blocks - 1 ? 1 : 0;

		}
		this._slotCount += instances;
		this._arguments[ 4 * draw ] = vertices;
		this._arguments[ 4 * draw + 1 ] = 0;
		this._arguments[ 4 * draw + 2 ] = 0;
		this._arguments[ 4 * draw + 3 ] = 0;

		// The workgroups in rows, where one row cannot hold them all.
		const groups = Math.ceil( instances / GroupSize );
		const across = Math.min( groups, MostGroupsInRow );
		return { draw, markFirst, listFirst, markEnd: this._markCount, row: across * GroupSize, across, down: Math.ceil( groups / across ), };

	}

	/**
	 * Records the compute pass that lists the blades of some of the frame's draws: before the pass that draws them.
	 *
	 * @param {GPUCommandEncoder} encoder
	 * @param {GPUBindGroup} frameGroup - The frame's uniforms, in `frameLayout`.
	 * @param {GPUBindGroup} lawnGroup
	 * @param {Array<Object>} draws - As GrassLayer.planAll gives them.
	 */
	grow( encoder, frameGroup, lawnGroup, draws ) {

		const listed = draws.filter( draw => draw.listed !== null );
		if ( listed.length === 0 ) return;

		// Their marks, all clear to begin with: one after another, from the first of these draws' to the last's.
		const markFirst = listed[ 0 ].listed.markFirst, marks = listed[ listed.length - 1 ].listed.markEnd - markFirst;
		encoder.clearBuffer( this._marks, markFirst / 8, marks / 8 );

		const pass = encoder.beginComputePass( { label: 'grow blades' } );
		pass.setBindGroup( 1, lawnGroup );
		pass.setBindGroup( 2, this._group );

		// Each draw's slots are gone through and marked ...
		pass.setPipeline( this._grow );

		for ( const draw of listed ) {

			pass.setBindGroup( 0, frameGroup, [ draw.layer ] );
			pass.dispatchWorkgroups( draw.listed.across, draw.listed.down, 1 );

		}

		// ... and then the marks of all of them are listed, a step at a time: each reads what the one before wrote.
		// (Told where the marks are as a draw is: its first mark, and how many.)
		this._constants[ 12 ] = markFirst;
		this._constants[ 13 ] = marks;
		pass.setBindGroup( 0, frameGroup, [ this._push.push( this._constants ) ] );
		const blockGroups = Math.ceil( marks / SlotsInBlock / GroupSize );
		pass.setPipeline( this._countBlocks );
		pass.dispatchWorkgroups( blockGroups, 1, 1 );
		pass.setPipeline( this._placeBlocks );
		pass.dispatchWorkgroups( blockGroups, 1, 1 );
		pass.setPipeline( this._listBlades );
		pass.dispatchWorkgroups( Math.ceil( marks / 32 / GroupSize ), 1, 1 );
		pass.end();

	}

	/** Sends the frame's draws, and what each block of marks belongs to, to the GPU: each draw with no instances yet. Call before submitting the frame's commands. */
	upload() {

		if ( this._drawCount === 0 ) return;

		this.device.queue.writeBuffer( this.draws, 0, this._arguments, 0, this._drawCount * 4 );
		this.device.queue.writeBuffer( this._blockTable, 0, this._blocks, 0, this._markCount / SlotsInBlock * 4 );

	}

	dispose() {

		for ( const buffer of [ this._marks, this._wordOffsets, this._blockCounts, this._blockOffsets, this.slots, this.draws, this._blockTable ] ) buffer.destroy();

	}

}

export { DrawBytes };
