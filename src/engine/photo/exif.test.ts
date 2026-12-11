import { describe, expect, it } from 'vitest';
import { gpsEntries, tiff } from './build';
import { emptyTiff, orientationOf, orientationTiff, placeOf, readTiff, TAG, text, tiffIn } from './exif';

const CAMERA = tiff({
  ifd0: [
    [TAG.make, 2, 'Faxeum'],
    [TAG.model, 2, 'Test Camera'],
    [TAG.orientation, 3, [6]],
  ],
  exif: [
    [TAG.dateTimeOriginal, 2, '2026:12:01 09:41:07'],
    [TAG.bodySerial, 2, 'TEST-0042'],
  ],
  gps: [
    ...gpsEntries(38.7075, -9.1364),
    [0x05, 1, new Uint8Array([1])],
    [0x06, 5, [125, 10]],
    [0x07, 5, [9, 1, 41, 1, 7, 1]],
    [0x1d, 2, '2026:12:01'],
    [0x10, 2, 'T'],
    [0x11, 5, [18050, 100]],
  ],
  thumbnail: new Uint8Array(300).fill(7),
});

describe('readTiff', () => {
  it('reads IFD0, the Exif and GPS directories and the preview, in both byte orders', () => {
    for (const littleEndian of [false, true]) {
      const block = tiff({
        littleEndian,
        ifd0: [[TAG.make, 2, 'Faxeum']],
        exif: [[TAG.lensModel, 2, 'Test Lens']],
        gps: gpsEntries(-33.8568, 151.2153),
        thumbnail: new Uint8Array(10),
      });
      const read = readTiff(block);
      expect(read?.ifd0.get(TAG.make)).toBe('Faxeum');
      expect(read?.exif.get(TAG.lensModel)).toBe('Test Lens');
      expect(read?.thumbnail).toBe(10);
      const place = read && placeOf(read.gps);
      expect(place?.lat).toBeCloseTo(-33.8568, 4);
      expect(place?.lon).toBeCloseTo(151.2153, 4);
    }
  });

  it('turns the GPS directory into a place: altitude below sea level, direction, satellite time', () => {
    const read = readTiff(CAMERA);
    expect(read).not.toBeNull();
    const place = read && placeOf(read.gps);
    expect(place).toMatchObject({ altitude: -12.5, direction: 180.5, time: '2026-12-01T09:41:07Z' });
    expect(place?.lat).toBeCloseTo(38.7075, 4);
    expect(place?.lon).toBeCloseTo(-9.1364, 4);
    expect(orientationOf(read)).toBe(6);
  });

  it('treats 0,0 and out-of-range values as no position, and 0/0 seconds as 0', () => {
    expect(placeOf(readTiff(tiff({ gps: gpsEntries(0, 0) }))?.gps ?? new Map())).toBeNull();
    const far = tiff({
      gps: [
        [1, 2, 'N'],
        [2, 5, [95, 1, 0, 1, 0, 1]],
        [3, 2, 'E'],
        [4, 5, [10, 1, 0, 1, 0, 1]],
      ],
    });
    expect(placeOf(readTiff(far)?.gps ?? new Map())).toBeNull();
    const zero = tiff({
      gps: [
        [1, 2, 'N'],
        [2, 5, [51, 1, 30, 1, 0, 0]],
        [3, 2, 'W'],
        [4, 5, [0, 1, 7, 1, 0, 0]],
      ],
    });
    const place = placeOf(readTiff(zero)?.gps ?? new Map());
    expect(place?.lat).toBeCloseTo(51.5, 6);
    expect(place?.lon).toBeCloseTo(-7 / 60, 6);
  });

  it('survives broken offsets, a directory that points at itself and garbage', () => {
    const block = tiff({ ifd0: [[TAG.make, 2, 'A long maker name']] });
    const view = new DataView(block.buffer);
    view.setUint32(8 + 2 + 8, 0xfffff0); // the string's offset, far past the end
    expect(readTiff(block)?.ifd0.size).toBe(0);
    const loop = tiff({ ifd0: [[TAG.make, 2, 'Faxeum']] });
    new DataView(loop.buffer).setUint32(8 + 2 + 12, 8); // next IFD = IFD0 again
    expect(readTiff(loop)?.ifd0.get(TAG.make)).toBe('Faxeum');
    expect(readTiff(new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 99]))?.ifd0.size).toBe(0);
    expect(readTiff(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(readTiff(new Uint8Array(3))).toBeNull();
  });
});

describe('the TIFFs a clean copy keeps', () => {
  it('orientationTiff holds the orientation and nothing else', () => {
    const block = orientationTiff(6);
    expect(block.length).toBe(26);
    const read = readTiff(block);
    expect(orientationOf(read)).toBe(6);
    expect(read?.ifd0.size).toBe(1);
    expect(read?.exif.size).toBe(0);
    expect(read?.gps.size).toBe(0);
  });

  it('emptyTiff is valid and empty', () => {
    const read = readTiff(emptyTiff());
    expect(read?.ifd0.size).toBe(0);
    expect(orientationOf(read)).toBeNull();
  });
});

describe('text and tiffIn', () => {
  it('decodes UTF-8 or Latin-1, ends at NUL runs and drops control characters', () => {
    expect(text(new TextEncoder().encode('Zoë\0\0'))).toBe('Zoë');
    expect(text(new Uint8Array([0x5a, 0x6f, 0xeb]))).toBe('Zoë');
    expect(text(new TextEncoder().encode('a\0b\u0007c\n'))).toBe('a, b c');
  });

  it('finds the TIFF header with or without the Exif prefix', () => {
    const block = tiff({ ifd0: [[TAG.make, 2, 'Faxeum']] });
    expect(tiffIn(block)?.length).toBe(block.length);
    const prefixed = new Uint8Array([...new TextEncoder().encode('Exif\0\0'), ...block]);
    expect(tiffIn(prefixed)?.length).toBe(block.length);
    expect(tiffIn(new Uint8Array(100))).toBeNull();
  });
});
