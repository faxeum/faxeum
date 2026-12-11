import { describe, expect, it } from 'vitest';
import { concat, PhotoError } from './blocks';
import {
  exifSegment,
  gpsEntries,
  jfifSegment,
  segment,
  tiff,
  tinyJpeg,
  xmpPacket,
  xmpSegment,
} from './build';
import { orientationOf, placeOf, readTiff, TAG } from './exif';
import { readIptc, stripJpeg } from './jpeg';

const ascii = (value: string) => new TextEncoder().encode(value);
const SOI = new Uint8Array([0xff, 0xd8]);
const EOI = new Uint8Array([0xff, 0xd9]);

const EXIF = exifSegment(
  tiff({
    ifd0: [
      [TAG.make, 2, 'Faxeum'],
      [TAG.model, 2, 'Test Camera'],
    ],
    exif: [[TAG.bodySerial, 2, 'TEST-0042']],
    gps: gpsEntries(38.7075, -9.1364),
    thumbnail: tinyJpeg({ width: 8, height: 8 }),
  }),
);
const XMP = xmpSegment(xmpPacket('xmp:CreatorTool="Sample Editor 1.0"'));
const EXTENDED_XMP = segment(0xe1, ascii('http://ns.adobe.com/xmp/extension/\0more'));
const ICC = segment(0xe2, concat([ascii('ICC_PROFILE\0'), new Uint8Array([1, 1, 9, 9, 9])]));
const MPF = segment(0xe2, ascii('MPF\0MM\0*'));
const ADOBE = segment(0xee, concat([ascii('Adobe'), new Uint8Array([0, 100, 0, 0, 0, 0, 1])]));
const JFXX = segment(0xe0, ascii('JFXX\0\x10thumb'));
const DUCKY = segment(0xec, ascii('Ducky\0\x01\0\x04\0\0\0\x50'));
const C2PA = segment(0xeb, ascii('JP\0\x01jumbc2pa'));
const COMMENT = segment(0xfe, ascii('Shot from my balcony'));

/** IPTC IIM inside a Photoshop APP13 segment: city (2:90) and by-line (2:80). */
function iptcSegment(): Uint8Array {
  const dataset = (n: number, value: string) => {
    const bytes = ascii(value);
    return new Uint8Array([0x1c, 2, n, bytes.length >> 8, bytes.length & 0xff, ...bytes]);
  };
  const iim = concat([dataset(90, 'Lisbon'), dataset(80, 'Sam Sample')]);
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, iim.length);
  const resource = concat([
    ascii('8BIM'),
    new Uint8Array([0x04, 0x04, 0, 0]),
    size,
    iim,
    new Uint8Array(iim.length % 2),
  ]);
  return segment(0xed, concat([ascii('Photoshop 3.0\0'), resource]));
}

/** A progressive-style image: two scans with a table and a comment between them, stuffed bytes and a restart marker. */
function scans(between: Uint8Array = new Uint8Array()) {
  return concat([
    segment(0xdb, new Uint8Array([0, ...new Array(64).fill(1)])),
    segment(0xc2, new Uint8Array([8, 0, 16, 0, 16, 1, 1, 0x11, 0])),
    segment(0xc4, new Uint8Array([0, 1, ...new Array(15).fill(0), 0])),
    segment(0xdd, new Uint8Array([0, 4])),
    segment(0xda, new Uint8Array([1, 1, 0, 0, 0, 0])),
    new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd7, 0x01]),
    between,
    segment(0xc4, new Uint8Array([0x10, 1, ...new Array(15).fill(0), 0])),
    segment(0xda, new Uint8Array([1, 1, 0, 1, 63, 0])),
    new Uint8Array([0x78, 0xff, 0x00, 0x9a]),
    EOI,
  ]);
}

describe('stripJpeg', () => {
  it('keeps JFIF, the color profile, Adobe and every image byte; drops the rest and what follows the image', () => {
    const image = scans();
    const after = concat([tinyJpeg({ width: 8, height: 8 }), ascii('....ftypmp42')]);
    const file = concat([
      SOI,
      jfifSegment(),
      EXIF,
      XMP,
      EXTENDED_XMP,
      ICC,
      MPF,
      iptcSegment(),
      JFXX,
      DUCKY,
      C2PA,
      ADOBE,
      COMMENT,
      image,
      after,
    ]);
    const { clean, removed, kept, meta } = stripJpeg(file);
    expect(clean).toEqual(concat([SOI, jfifSegment(), ICC, ADOBE, image]));
    expect(kept).toEqual(['Color profile']);
    expect(removed.map((block) => [block.kind, block.bytes])).toEqual([
      ['exif', EXIF.length],
      ['xmp', XMP.length + EXTENDED_XMP.length],
      ['images', MPF.length + after.length],
      ['iptc', iptcSegment().length],
      ['thumbnail', JFXX.length],
      ['maker', DUCKY.length],
      ['credentials', C2PA.length],
      ['comment', COMMENT.length],
    ]);

    expect(meta.tiff?.ifd0.get(TAG.model)).toBe('Test Camera');
    expect(meta.tiff?.thumbnail).toBeGreaterThan(0);
    expect(meta.tiff && placeOf(meta.tiff.gps)?.lat).toBeCloseTo(38.7075, 4);
    expect(meta.xmp?.props.get('xmp:CreatorTool')).toEqual(['Sample Editor 1.0']);
    expect(meta.iptc?.get(90)).toEqual(['Lisbon']);
    expect(meta.comments).toEqual(['Shot from my balcony']);

    // Read again: nothing left to remove.
    const again = stripJpeg(clean ?? new Uint8Array());
    expect(again.removed).toEqual([]);
    expect(again.clean).toEqual(clean);
  });

  it('drops a comment between two scans and keeps both scans byte for byte', () => {
    const { clean } = stripJpeg(concat([SOI, scans(COMMENT)]));
    expect(clean).toEqual(concat([SOI, scans()]));
  });

  it('keeps a rotated photo upright with a 26-byte Exif in the old Exif place', () => {
    const rotated = exifSegment(
      tiff({
        ifd0: [[TAG.orientation, 3, [6]]],
        gps: gpsEntries(38.7075, -9.1364),
        exif: [[TAG.ownerName, 2, 'Sam']],
      }),
    );
    const image = scans();
    const { clean, kept } = stripJpeg(concat([SOI, jfifSegment(), rotated, ICC, image]));
    expect(kept).toEqual(['Color profile', 'Orientation']);
    const minimal =
      clean?.subarray(2 + jfifSegment().length, 2 + jfifSegment().length + 36) ?? new Uint8Array();
    expect([...minimal.subarray(0, 4)]).toEqual([0xff, 0xe1, 0, 34]);
    const read = readTiff(minimal.subarray(10));
    expect(orientationOf(read)).toBe(6);
    expect(read?.gps.size).toBe(0);
    expect(read?.exif.size).toBe(0);
    expect(clean?.subarray(2 + jfifSegment().length + 36)).toEqual(concat([ICC, image]));
  });

  it('reads a second Exif block too: its place counts when the first has none', () => {
    const first = exifSegment(tiff({ ifd0: [[TAG.make, 2, 'Faxeum']] }));
    const second = exifSegment(
      tiff({ ifd0: [[TAG.model, 2, 'Test Camera']], gps: gpsEntries(38.7075, -9.1364) }),
    );
    const image = tinyJpeg();
    const { meta, clean } = stripJpeg(tinyJpeg({ segments: [first, second] }));
    expect(meta.tiff?.ifd0.get(TAG.make)).toBe('Faxeum');
    expect(meta.tiff && placeOf(meta.tiff.gps)?.lat).toBeCloseTo(38.7075, 4);
    expect(clean).toEqual(image);
  });

  it('keeps the JFIF header but not the preview it can carry', () => {
    const header = [...ascii('JFIF\0'), 1, 2, 0, 0, 1, 0, 1];
    const withPreview = segment(0xe0, new Uint8Array([...header, 2, 1, ...new Array(6).fill(200)]));
    const { clean, removed } = stripJpeg(tinyJpeg({ segments: [withPreview] }));
    expect(clean).toEqual(tinyJpeg({ segments: [segment(0xe0, new Uint8Array([...header, 0, 0]))] }));
    expect(removed).toEqual([{ kind: 'thumbnail', what: 'Thumbnail', bytes: 6 }]);
  });

  it('handles fill bytes before markers and a file with no end marker', () => {
    const image = scans().subarray(0, -2);
    const filled = concat([SOI, new Uint8Array([0xff, 0xff]), COMMENT, image]);
    expect(stripJpeg(filled).clean).toEqual(concat([SOI, image]));
  });

  it('reports an Exif block it cannot read, instead of saying there was nothing', () => {
    const broken = segment(0xe1, ascii('Exif\0\0no TIFF header in here'));
    const { removed, clean } = stripJpeg(concat([SOI, broken, scans()]));
    expect(removed).toEqual([{ kind: 'exif', what: 'Exif (camera, time and place)', bytes: broken.length }]);
    expect(clean).toEqual(concat([SOI, scans()]));
  });

  it('refuses damaged files plainly', () => {
    expect(() => stripJpeg(new Uint8Array([0xff, 0xd8, 0x00, 0x01]))).toThrow(PhotoError);
    expect(() => stripJpeg(concat([SOI, new Uint8Array([0xff, 0xe1, 0x40, 0x00, 1, 2])]))).toThrow('cut off');
  });
});

describe('readIptc', () => {
  it('reads record 2 out of the 8BIM resources', () => {
    const body = iptcSegment().subarray(4);
    expect([...readIptc(body)]).toEqual([
      [90, ['Lisbon']],
      [80, ['Sam Sample']],
    ]);
  });
});
