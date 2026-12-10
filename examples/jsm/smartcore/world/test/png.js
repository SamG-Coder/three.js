// A small PNG writer and reader for the tests: 8 bits a channel, RGBA (and RGB when reading), no interlacing. Node only.

import zlib from 'node:zlib';
import fs from 'node:fs';

const crcTable = new Uint32Array( 256 );
for ( let n = 0; n < 256; n ++ ) {

	let c = n;
	for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xEDB88320 ^ ( c >>> 1 ) : c >>> 1;
	crcTable[ n ] = c >>> 0;

}

function crc( bytes ) {

	let c = 0xFFFFFFFF;
	for ( let n = 0; n < bytes.length; n ++ ) c = crcTable[ ( c ^ bytes[ n ] ) & 255 ] ^ ( c >>> 8 );
	return ( c ^ 0xFFFFFFFF ) >>> 0;

}

function chunk( type, data ) {

	const out = Buffer.alloc( 12 + data.length );
	out.writeUInt32BE( data.length, 0 );
	out.write( type, 4, 'latin1' );
	Buffer.from( data.buffer, data.byteOffset, data.length ).copy( out, 8 );
	out.writeUInt32BE( crc( out.subarray( 4, 8 + data.length ) ), 8 + data.length );
	return out;

}

/** Writes four bytes a dot (red, green, blue, alpha), row by row from the top. */
export function writePng( path, rgba, width, height ) {

	const header = Buffer.alloc( 13 );
	header.writeUInt32BE( width, 0 );
	header.writeUInt32BE( height, 4 );
	header[ 8 ] = 8; header[ 9 ] = 6;
	const raw = Buffer.alloc( ( width * 4 + 1 ) * height );
	for ( let y = 0; y < height; y ++ ) {

		Buffer.from( rgba.buffer, rgba.byteOffset + y * width * 4, width * 4 ).copy( raw, y * ( width * 4 + 1 ) + 1 );

	}

	fs.writeFileSync( path, Buffer.concat( [
		Buffer.from( [ 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A ] ),
		chunk( 'IHDR', header ), chunk( 'IDAT', zlib.deflateSync( raw, { level: 6 } ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] ) );

}

/** Reads a PNG: { width, height, rgba }. */
export function readPng( path ) {

	const file = fs.readFileSync( path );
	let at = 8, width = 0, height = 0, channels = 4;
	const parts = [];
	while ( at < file.length ) {

		const length = file.readUInt32BE( at ), type = file.toString( 'latin1', at + 4, at + 8 ), data = file.subarray( at + 8, at + 8 + length );
		if ( type === 'IHDR' ) {

			width = data.readUInt32BE( 0 ); height = data.readUInt32BE( 4 );
			if ( data[ 8 ] !== 8 || ( data[ 9 ] !== 6 && data[ 9 ] !== 2 ) || data[ 12 ] !== 0 ) throw new Error( 'readPng: only 8-bit RGB or RGBA, not interlaced' );
			channels = data[ 9 ] === 6 ? 4 : 3;

		} else if ( type === 'IDAT' ) {

			parts.push( data );

		}

		at += 12 + length;

	}

	const raw = zlib.inflateSync( Buffer.concat( parts ) ), stride = width * channels;
	const lines = new Uint8Array( stride * height ), rgba = new Uint8Array( width * height * 4 );
	for ( let y = 0; y < height; y ++ ) {

		const filter = raw[ y * ( stride + 1 ) ], from = y * ( stride + 1 ) + 1, to = y * stride;
		for ( let x = 0; x < stride; x ++ ) {

			const left = x >= channels ? lines[ to + x - channels ] : 0, up = y > 0 ? lines[ to + x - stride ] : 0, upLeft = x >= channels && y > 0 ? lines[ to + x - stride - channels ] : 0;
			let predicted = 0;
			if ( filter === 1 ) predicted = left;
			else if ( filter === 2 ) predicted = up;
			else if ( filter === 3 ) predicted = ( left + up ) >> 1;
			else if ( filter === 4 ) {

				const p = left + up - upLeft, pa = Math.abs( p - left ), pb = Math.abs( p - up ), pc = Math.abs( p - upLeft );
				predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;

			}

			lines[ to + x ] = raw[ from + x ] + predicted;

		}

	}

	for ( let n = 0; n < width * height; n ++ ) {

		rgba[ n * 4 ] = lines[ n * channels ]; rgba[ n * 4 + 1 ] = lines[ n * channels + 1 ]; rgba[ n * 4 + 2 ] = lines[ n * channels + 2 ];
		rgba[ n * 4 + 3 ] = channels === 4 ? lines[ n * channels + 3 ] : 255;

	}

	return { width, height, rgba };

}
