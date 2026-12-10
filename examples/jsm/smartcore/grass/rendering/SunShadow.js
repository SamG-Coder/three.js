/**
 * Fits the shadow map to what needs shadows: a box seen from the sun's direction that just
 * contains every plant that can cast a shadow into view (Rendering/SunShadow.cs). The closer the
 * camera is to the ground, the smaller that box, and the finer the shadows.
 */

import { createLookAt, createOrthographicOffCenter, identity, multiply, transformPoint } from '../../engine/Numerics.js';

/** Width and height of the shadow map in texels. */
export const MapSize = 4096;

/** The box's width is rounded up to a multiple of this (m), so that it changes rarely as the camera moves. */
const SizeStep = 0.5;

/** Space (m) left in front of and behind the casters along the sun's direction. */
const DepthMargin = 0.5;

/**
 * @param {Array<number>} toSun - Unit vector towards the sun.
 * @param {Array<number>} boundsMin - Corner of the box around the shadow casters.
 * @param {Array<number>} boundsMax - Opposite corner; if it is below boundsMin there are no casters.
 * @param {number} [mapSize] - The map's side in texels.
 * @return {{matrix: Float32Array, texelSize: number}} World to the shadow map's clip space, and the metres one texel of the map covers.
 */
export function fit( toSun, boundsMin, boundsMax, mapSize = MapSize ) {

	if ( boundsMin[ 0 ] > boundsMax[ 0 ] || toSun[ 1 ] <= 0 ) {

		return { matrix: identity(), texelSize: SizeStep / mapSize };

	}

	// Look along the sunlight. Any 'up' will do as long as it is fixed in the world and not
	// parallel to the light.
	const up = Math.abs( toSun[ 2 ] ) < 0.99 ? [ 0, 0, 1 ] : [ 1, 0, 0 ];
	const view = createLookAt( toSun, [ 0, 0, 0 ], up );

	const min = [ Infinity, Infinity, Infinity ];
	const max = [ - Infinity, - Infinity, - Infinity ];

	for ( let corner = 0; corner < 8; corner ++ ) {

		const seen = transformPoint( [
			( corner & 1 ) === 0 ? boundsMin[ 0 ] : boundsMax[ 0 ],
			( corner & 2 ) === 0 ? boundsMin[ 1 ] : boundsMax[ 1 ],
			( corner & 4 ) === 0 ? boundsMin[ 2 ] : boundsMax[ 2 ] ], view );

		for ( let i = 0; i < 3; i ++ ) {

			min[ i ] = Math.min( min[ i ], seen[ i ] );
			max[ i ] = Math.max( max[ i ], seen[ i ] );

		}

	}

	// A square whose size and position only take values on a grid: as the camera moves, the map
	// shifts by whole texels, so the shadows' edges do not crawl.
	const size = Math.ceil( Math.max( max[ 0 ] - min[ 0 ], max[ 1 ] - min[ 1 ] ) / SizeStep ) * SizeStep;
	const texelSize = size / mapSize;
	const left = Math.floor( min[ 0 ] / texelSize ) * texelSize;
	const bottom = Math.floor( min[ 1 ] / texelSize ) * texelSize;

	// The view looks down -Z, so the nearest caster has the largest z.
	const projection = createOrthographicOffCenter( left, left + size, bottom, bottom + size, - max[ 2 ] - DepthMargin, - min[ 2 ] + DepthMargin );
	return { matrix: multiply( view, projection ), texelSize };

}
