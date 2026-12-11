import { describe, expect, it } from 'vitest';
import { gpsEntries, tiff, vp8x, webpChunk, webpFile, xmpPacket } from './build';
import { orientationOf, placeOf, readTiff, TAG } from './exif';
import { stripWebp } from './webp';

const ascii = (value: string) => new TextEncoder().encode(value);
const EXIF = tiff({ ifd0: [[TAG.model, 2, 'Test Camera']], gps: gpsEntries(38.7075, -9.1364) });
const ICCP = webpChunk('ICCP', new Uint8Array([1, 2, 3]));
// Odd-sized image data, so its padding byte is part of the test.
const VP8 = webpChunk('VP8 ', new Uint8Array(41).fill(9));

const riffSize = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);

describe('stripWebp', () => {
  it('drops Content Credentials (C2PA), which has no VP8X flag', () => {
    const file = webpFile([vp8x(0x20, 640, 480), ICCP, VP8, webpChunk('C2PA', ascii('jumbc2pa Sam Sample'))]);
    const { clean, removed } = stripWebp(file);
    expect(clean).toEqual(webpFile([vp8x(0x20, 640, 480), ICCP, VP8]));
    expect(removed.map((block) => block.kind)).toEqual(['credentials']);
  });

  it('drops EXIF and XMP, clears their flags and fixes the RIFF size', () => {
    const file = webpFile([
      vp8x(0x20 | 0x08 | 0x04, 640, 480),
      ICCP,
      VP8,
      webpChunk('EXIF', EXIF),
      webpChunk('XMP ', ascii(xmpPacket('xmp:CreatorTool="Sample Editor 1.0"'))),
    ]);
    const { clean, removed, kept, meta } = stripWebp(file);
    expect(clean).toEqual(webpFile([vp8x(0x20, 640, 480), ICCP, VP8]));
    expect(riffSize(clean ?? new Uint8Array())).toBe((clean?.length ?? 0) - 8);
    expect(removed.map((block) => block.kind)).toEqual(['exif', 'xmp']);
    expect(kept).toEqual(['Color profile']);
    expect(meta.tiff && placeOf(meta.tiff.gps)?.lat).toBeCloseTo(38.7075, 4);
    expect(meta.xmp?.props.get('xmp:CreatorTool')).toEqual(['Sample Editor 1.0']);
  });

  it('reads EXIF written with the JPEG-style prefix too', () => {
    const prefixed = new Uint8Array([...ascii('Exif\0\0'), ...EXIF]);
    const { meta } = stripWebp(webpFile([vp8x(0x08), VP8, webpChunk('EXIF', prefixed)]));
    expect(meta.tiff?.ifd0.get(TAG.model)).toBe('Test Camera');
  });

  it('keeps a rotated photo upright: an EXIF chunk with only the orientation, flag still set', () => {
    const rotated = tiff({ ifd0: [[TAG.orientation, 3, [6]]], gps: gpsEntries(1, 1) });
    const { clean, kept } = stripWebp(webpFile([vp8x(0x08 | 0x04), VP8, webpChunk('EXIF', rotated)]));
    expect(kept).toEqual(['Orientation']);
    expect(clean?.[20]).toBe(0x08);
    const exif = clean?.subarray(12 + 18 + VP8.length) ?? new Uint8Array();
    expect(String.fromCharCode(...exif.subarray(0, 4))).toBe('EXIF');
    const read = readTiff(exif.subarray(8));
    expect(orientationOf(read)).toBe(6);
    expect(read?.gps.size).toBe(0);
  });

  it('leaves a simple WebP with nothing to remove as it was, and refuses a cut-off one', () => {
    const simple = webpFile([VP8]);
    expect(stripWebp(simple).clean).toEqual(simple);
    expect(stripWebp(simple).removed).toEqual([]);
    expect(() => stripWebp(simple.subarray(0, 30))).toThrow('cut off');
  });
});
