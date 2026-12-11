import { describe, expect, it } from 'vitest';
import { concat } from './blocks';
import { box, gpsEntries, type HeifSpec, heifFile, tiff, xmpPacket } from './build';
import { orientationOf, placeOf, readTiff, TAG, tiffIn } from './exif';
import { HEIF_REFUSED, stripHeif } from './heif';
import { readXmp } from './xmp';

const ascii = (value: string) => new TextEncoder().encode(value);
// An Exif item: a 4-byte offset to the TIFF header (6, past "Exif\0\0"), then the Exif block.
const EXIF = concat([
  new Uint8Array([0, 0, 0, 6]),
  ascii('Exif\0\0'),
  tiff({
    ifd0: [
      [TAG.make, 2, 'Apple'],
      [TAG.model, 2, 'iPhone Test'],
    ],
    gps: gpsEntries(38.7075, -9.1364),
  }),
]);
const XMP = ascii(xmpPacket('photoshop:City="Lisbon" xmp:CreatorTool="17.4.1"'));
// Stands in for the coded image: a pattern that must come through untouched.
const IMAGE = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 0xff);

const items = (extra: Partial<HeifSpec['items'][number]> = {}): HeifSpec['items'] => [
  { id: 1, type: 'hvc1', data: IMAGE },
  { id: 2, type: 'Exif', data: EXIF, ...extra },
  { id: 3, type: 'mime', contentType: 'application/rdf+xml', data: XMP },
];

function indexOf(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  for (
    let at = haystack.indexOf(needle[0] ?? 0, from);
    at >= 0;
    at = haystack.indexOf(needle[0] ?? 0, at + 1)
  )
    if (needle.every((byte, i) => haystack[at + i] === byte)) return at;
  return -1;
}

/** Where the builder put a payload: split into n pieces the way heifFile splits it. */
function regions(file: Uint8Array, payload: Uint8Array, n = 1): Array<[number, number]> {
  const step = Math.ceil(payload.length / n);
  return Array.from({ length: n }, (_, i) => {
    const piece = payload.subarray(i * step, (i + 1) * step);
    const at = indexOf(file, piece);
    return [at, at + piece.length] as [number, number];
  });
}

/** The file is cleaned in place: same length, and only bytes inside the metadata items changed. */
function expectInPlace(file: Uint8Array, clean: Uint8Array | null, allowed: Array<[number, number]>) {
  expect(clean?.length).toBe(file.length);
  const changed: number[] = [];
  file.forEach((byte, i) => {
    if (clean?.[i] !== byte) changed.push(i);
  });
  expect(changed.length).toBeGreaterThan(0);
  expect(changed.filter((i) => !allowed.some(([start, end]) => i >= start && i < end))).toEqual([]);
  expect(indexOf(clean ?? new Uint8Array(), IMAGE)).toBe(indexOf(file, IMAGE));
}

/** Nothing left to read in the clean copy: no GPS, no XMP properties. */
function expectNothingLeft(clean: Uint8Array | null) {
  const again = stripHeif(clean ?? new Uint8Array());
  expect(again.problem).toBeNull();
  expect(again.meta.tiff?.ifd0.size ?? 0).toBe(0);
  expect(again.meta.tiff && placeOf(again.meta.tiff.gps)).toBeFalsy();
  expect(again.meta.xmp?.props.size ?? 0).toBe(0);
}

describe('stripHeif', () => {
  it('reads the Exif and XMP items and overwrites them in place, leaving every other byte', () => {
    const file = heifFile({ items: items() });
    const { clean, removed, meta, problem } = stripHeif(file);
    expect(problem).toBeNull();
    expect(meta.tiff?.ifd0.get(TAG.model)).toBe('iPhone Test');
    expect(meta.tiff && placeOf(meta.tiff.gps)?.lat).toBeCloseTo(38.7075, 4);
    expect(meta.xmp?.props.get('photoshop:City')).toEqual(['Lisbon']);
    expect(removed).toEqual([
      { kind: 'exif', what: 'Exif (camera, time and place)', bytes: EXIF.length },
      { kind: 'xmp', what: 'XMP (editing and descriptions)', bytes: XMP.length },
    ]);
    expectInPlace(file, clean, [...regions(file, EXIF), ...regions(file, XMP)]);
    expectNothingLeft(clean);

    // What replaced them is valid: an empty TIFF behind the 4-byte offset, an empty XMP packet padded with spaces.
    const [exifAt] = regions(file, EXIF)[0] ?? [0];
    const empty = readTiff(
      tiffIn(clean?.subarray(exifAt + 4, exifAt + EXIF.length) ?? new Uint8Array()) ?? new Uint8Array(),
    );
    expect(empty?.ifd0.size).toBe(0);
    const [xmpAt] = regions(file, XMP)[0] ?? [0];
    const packet = new TextDecoder().decode(clean?.subarray(xmpAt, xmpAt + XMP.length));
    expect(packet.trimEnd()).toBe('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>');
    expect(readXmp(packet).props.size).toBe(0);
  });

  it.each([
    ['iloc version 0', { ilocVersion: 0 as const }],
    ['iloc version 2 with 8-byte offsets', { ilocVersion: 2 as const, offsetSize: 8 as const }],
    ['a base offset', { baseOffset: true }],
    ['an AVIF brand', { brand: 'avif' }],
  ])('works with %s', (_, spec) => {
    const file = heifFile({ items: items(), ...spec });
    const { clean, problem } = stripHeif(file);
    expect(problem).toBeNull();
    expectInPlace(file, clean, [...regions(file, EXIF), ...regions(file, XMP)]);
    expectNothingLeft(clean);
  });

  it('turns a Content Credentials (C2PA) box into a free box of the same size', () => {
    const id = [
      0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81,
    ];
    const c2pa = box('uuid', new Uint8Array(id), ascii('jumbc2pa Sam Sample SN-0042'));
    const file = heifFile({ items: items(), extra: [c2pa] });
    const { clean, removed } = stripHeif(file);
    expect(clean?.length).toBe(file.length);
    expect(clean?.subarray(file.length - c2pa.length)).toEqual(box('free', new Uint8Array(c2pa.length - 8)));
    expect(removed.map((block) => block.kind)).toEqual(['credentials', 'exif', 'xmp']);
  });

  it('keeps the orientation in the Exif it writes back', () => {
    const rotated = concat([
      new Uint8Array(4),
      tiff({ ifd0: [[TAG.orientation, 3, [6]]], gps: gpsEntries(1, 1) }),
    ]);
    const file = heifFile({
      items: [
        { id: 1, type: 'hvc1', data: IMAGE },
        { id: 2, type: 'Exif', data: rotated },
      ],
    });
    const { clean, kept, removed } = stripHeif(file);
    expect(kept).toEqual(['Orientation']);
    expect(removed.map((block) => block.kind)).toEqual(['exif']);
    const [at] = regions(file, rotated)[0] ?? [0];
    const left = readTiff(clean?.subarray(at + 4, at + rotated.length) ?? new Uint8Array());
    expect(orientationOf(left)).toBe(6);
    expect(left?.gps.size).toBe(0);
    expect(stripHeif(clean ?? new Uint8Array()).removed).toEqual([]);
  });

  it('overwrites an Exif item split into several extents', () => {
    const file = heifFile({ items: items({ extents: 3 }) });
    const { clean, meta } = stripHeif(file);
    expect(meta.tiff?.ifd0.get(TAG.make)).toBe('Apple');
    expectInPlace(file, clean, [...regions(file, EXIF, 3), ...regions(file, XMP)]);
    expectNothingLeft(clean);
  });

  it('overwrites an Exif item stored inside the meta box (idat)', () => {
    const file = heifFile({ items: items({ inIdat: true }) });
    const { clean, meta } = stripHeif(file);
    expect(meta.tiff && placeOf(meta.tiff.gps)?.lon).toBeCloseTo(-9.1364, 4);
    expectInPlace(file, clean, [...regions(file, EXIF), ...regions(file, XMP)]);
    expectNothingLeft(clean);
  });

  it('refuses what it cannot prove: items built from other items, missing data, image sequences', () => {
    const derived = stripHeif(heifFile({ items: items({ method: 2 }) }));
    expect(derived.clean).toBeNull();
    expect(derived.problem).toBe(HEIF_REFUSED);
    expect(derived.meta.xmp?.props.get('photoshop:City')).toEqual(['Lisbon']);

    const file = heifFile({ items: items() });
    // Point the Exif item past the end of the file.
    const at = regions(file, EXIF)[0]?.[0] ?? 0;
    const offsets = new DataView(file.buffer);
    for (let p = 0; p + 4 <= file.length; p++)
      if (offsets.getUint32(p) === at && offsets.getUint32(p + 4) === EXIF.length)
        offsets.setUint32(p, file.length);
    expect(stripHeif(file).clean).toBeNull();

    // Two extents from offset 0 with length 0 (to the end) would read the whole file twice: refused.
    const twice = heifFile({ items: items({ extents: 2 }) });
    const [start = 0, end = 0] = regions(twice, EXIF, 2)[0] ?? [];
    const iloc = new DataView(twice.buffer);
    for (let p = 0; p + 16 <= twice.length; p++)
      if (iloc.getUint32(p) === start && iloc.getUint32(p + 4) === end - start)
        for (let q = p; q < p + 16; q += 4) iloc.setUint32(q, 0);
    expect(stripHeif(twice)).toMatchObject({ clean: null, problem: HEIF_REFUSED });

    const sequence = stripHeif(heifFile({ items: items(), extra: [box('moov', new Uint8Array(8))] }));
    expect(sequence.clean).toBeNull();
    expect(sequence.problem).toMatch(/image sequence/);
  });

  it('refuses a file without a meta box or with a box that runs past the end', () => {
    expect(() => stripHeif(box('ftyp', ascii('heic')))).toThrow('no image information');
    const file = heifFile({ items: items() });
    expect(() => stripHeif(file.subarray(0, file.length - 10))).toThrow('cut off');
  });
});
