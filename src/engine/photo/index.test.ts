import { describe, expect, it } from 'vitest';
import { concat, PhotoError } from './blocks';
import {
  box,
  exifSegment,
  gpsEntries,
  heifFile,
  pngChunk,
  pngFile,
  textChunk,
  tiff,
  tinyJpeg,
  vp8x,
  webpChunk,
  webpFile,
  xmpPacket,
  xmpSegment,
} from './build';
import { readTiff, TAG } from './exif';
import { HEIF_REFUSED } from './heif';
import { cleanName, inspectPhoto, NOT_CLEANED, sniff, strayPlace } from './index';

const ascii = (value: string) => new TextEncoder().encode(value);
const EXIF = tiff({
  ifd0: [
    [TAG.make, 2, 'Faxeum'],
    [TAG.model, 2, 'Test Camera'],
  ],
  exif: [[TAG.bodySerial, 2, 'TEST-0042']],
  gps: gpsEntries(38.7075, -9.1364),
});
const XMP = xmpPacket(
  'xmp:CreatorTool="Sample Editor 1.0" exif:GPSLatitude="38,42.45N" exif:GPSLongitude="9,8.19W"',
);

describe('sniff', () => {
  it('knows formats by their bytes, never by name', () => {
    expect(sniff(tinyJpeg())).toBe('jpeg');
    expect(sniff(pngFile())).toBe('png');
    expect(sniff(webpFile([vp8x(0)]))).toBe('webp');
    expect(sniff(heifFile({ items: [] }))).toBe('heic');
    expect(sniff(heifFile({ brand: 'avif', items: [] }))).toBe('avif');
    expect(sniff(box('ftyp', ascii('qt  '), new Uint8Array(4), ascii('qt  ')))).toBe('video');
    expect(sniff(ascii('GIF89a'))).toBe('gif');
    expect(sniff(new Uint8Array([0x49, 0x49, 42, 0]))).toBe('tiff');
    expect(sniff(ascii('BM....'))).toBe('bmp');
    expect(sniff(new Uint8Array([0xff, 0x0a]))).toBe('jxl');
    expect(sniff(ascii('hello'))).toBe('unknown');
    expect(sniff(new Uint8Array())).toBe('unknown');
  });
});

describe('inspectPhoto', () => {
  it('shows a JPEG’s place and camera and hands back a copy with neither, image intact', async () => {
    const image = tinyJpeg();
    const file = concat([image.subarray(0, 2), exifSegment(EXIF), xmpSegment(XMP), image.subarray(2)]);
    const { report, clean } = await inspectPhoto(file);
    expect(report.format).toBe('jpeg');
    expect(report.headline).toEqual({
      kind: 'place',
      title: 'Shows where it was taken.',
      detail: '38.7075° N, 9.1364° W',
    });
    expect(report.place).toEqual({ lat: 38.7075, lon: -9.1364 });
    const shown = Object.fromEntries(report.fields.map((field) => [field.label, field.value]));
    expect(shown).toMatchObject({
      Camera: 'Faxeum Test Camera',
      'Serial number': 'TEST-0042',
      'Made with': 'Sample Editor 1.0',
    });
    expect(report.removed.map((block) => block.kind)).toEqual(['exif', 'xmp']);
    expect(report.problem).toBeNull();
    expect(clean).toEqual(image);
    expect(strayPlace(clean ?? new Uint8Array())).toBe(false);
  });

  it('cleans PNG, WebP, HEIC and AVIF the same way', async () => {
    const files = [
      pngFile({ before: [pngChunk('eXIf', EXIF), textChunk('Author', 'Sam Sample')] }),
      webpFile([
        vp8x(0x08 | 0x04),
        webpChunk('VP8 ', new Uint8Array(10)),
        webpChunk('EXIF', EXIF),
        webpChunk('XMP ', ascii(XMP)),
      ]),
      heifFile({
        items: [
          { id: 1, type: 'hvc1', data: new Uint8Array(64) },
          { id: 2, type: 'Exif', data: concat([new Uint8Array(4), EXIF]) },
        ],
      }),
      heifFile({
        brand: 'avif',
        items: [
          { id: 1, type: 'av01', data: new Uint8Array(64) },
          { id: 2, type: 'mime', contentType: 'application/rdf+xml', data: ascii(XMP) },
        ],
      }),
    ];
    for (const file of files) {
      const { report, clean } = await inspectPhoto(file);
      expect(report.problem).toBeNull();
      expect(report.headline.kind).toBe('place');
      expect(clean).not.toBeNull();
      // Dropped again, a clean copy has nothing to show and nothing to remove.
      const again = await inspectPhoto(clean ?? new Uint8Array());
      expect(again.report.fields).toEqual([]);
      expect(again.report.removed).toEqual([]);
      expect(again.report.headline.kind).toBe('none');
      expect(strayPlace(clean ?? new Uint8Array())).toBe(false);
    }
    expect((await inspectPhoto(files[3] ?? new Uint8Array())).report.format).toBe('avif');
  });

  it('keeps no copy when a place survives the cleaning, wherever it hides', async () => {
    // An unknown PNG chunk carrying an Exif block: kept by the rules, caught by the final search.
    const hidden = pngFile({ before: [pngChunk('prVt', EXIF)] });
    const { report, clean } = await inspectPhoto(hidden);
    expect(clean).toBeNull();
    expect(report.problem).toBe(NOT_CLEANED);
    expect(report.headline).toMatchObject({ kind: 'extra', title: "Holds data Faxeum can't read." });
  });

  it('says what holds extra data when there are no fields', async () => {
    const { report, clean } = await inspectPhoto(concat([tinyJpeg(), tinyJpeg({ width: 8, height: 8 })]));
    expect(report.headline).toMatchObject({ kind: 'extra', title: 'Holds extra data.' });
    expect(report.headline.detail).toMatch(/^Extra images after the photo, \d+\u00a0B$/);
    expect(clean).toEqual(tinyJpeg());
  });

  it('names a block it could not reach, and hands back no copy', async () => {
    const exif = concat([new Uint8Array(4), tiff({ gps: gpsEntries(1, 1) })]);
    const file = heifFile({
      items: [
        { id: 1, type: 'hvc1', data: new Uint8Array(32).fill(7) },
        { id: 2, type: 'Exif', data: exif, method: 2 },
      ],
    });
    const { report, clean } = await inspectPhoto(file);
    expect(clean).toBeNull();
    expect(report.problem).toBe(HEIF_REFUSED);
    expect(report.headline).toEqual({
      kind: 'extra',
      title: 'Holds extra data.',
      detail: "Exif (camera, time and place), stored in a way Faxeum can't read yet.",
    });
  });

  it('refuses files that are not supported photos, in plain words', async () => {
    await expect(inspectPhoto(ascii('GIF89a......'))).rejects.toThrow("GIF files aren't supported yet");
    await expect(inspectPhoto(ascii('just some text'))).rejects.toThrow(PhotoError);
    await expect(inspectPhoto(ascii('just some text'))).rejects.toThrow(
      "This isn't a photo Faxeum can read.",
    );
  });
});

describe('strayPlace', () => {
  it('finds an Exif position or an XMP position anywhere in the bytes', () => {
    const noise = Uint8Array.from({ length: 4000 }, (_, i) => (i * 31 + 7) & 0xff);
    expect(strayPlace(noise)).toBe(false);
    expect(strayPlace(concat([noise, EXIF, noise]))).toBe(true);
    expect(strayPlace(concat([noise, ascii('exif:GPSLatitude="1,2N"')]))).toBe(true);
    // An Exif block without a position is fine.
    expect(strayPlace(concat([noise, tiff({ ifd0: [[TAG.orientation, 3, [6]]] })]))).toBe(false);
    expect(readTiff(EXIF)?.gps.size).toBeGreaterThan(0);
  });
});

describe('cleanName', () => {
  it('adds -clean before the extension and keeps its case', () => {
    expect(cleanName('IMG_2041.HEIC', 'heic')).toBe('IMG_2041-clean.HEIC');
    expect(cleanName('sam.lisbon.jpg', 'jpeg')).toBe('sam.lisbon-clean.jpg');
    expect(cleanName('photo', 'png')).toBe('photo-clean.png');
    expect(cleanName('.hidden', 'webp')).toBe('.hidden-clean.webp');
    expect(cleanName('tower.jpg', 'heic')).toBe('tower-clean.heic');
    expect(cleanName('IMG_7.JPEG', 'jpeg')).toBe('IMG_7-clean.JPEG');
    expect(cleanName('', 'jpeg')).toBe('photo-clean.jpg');
  });
});
