import { describe, it, expect } from 'vitest';
import { imageDimensions } from '../dimensions';
import { pngOf } from './fixtures';

describe('imageDimensions', () => {
  it('reads a PNG header', () => {
    expect(imageDimensions(pngOf(720, 450), 'image/png')).toEqual({ width: 720, height: 450 });
  });

  it('reads a JPEG start-of-frame', () => {
    const sof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xc2, 0x02, 0xd0, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageDimensions(sof, 'image/jpeg')).toEqual({ width: 720, height: 450 });
  });

  it('reads a VP8X WebP header', () => {
    const buf = Buffer.alloc(40);
    buf.write('RIFF', 0, 'latin1');
    buf.write('WEBP', 8, 'latin1');
    buf.write('VP8X', 12, 'latin1');
    buf.writeUIntLE(719, 24, 3);
    buf.writeUIntLE(449, 27, 3);
    expect(imageDimensions(buf, 'image/webp')).toEqual({ width: 720, height: 450 });
  });

  it('null for anything it cannot read', () => {
    expect(imageDimensions(Buffer.from('nope'), 'image/png')).toBeNull();
    expect(imageDimensions(Buffer.alloc(40), 'image/gif')).toBeNull();
  });
});
