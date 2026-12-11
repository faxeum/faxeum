import { describe, expect, it } from 'vitest';
import { concat } from './blocks';
import { gpsEntries, pngChunk, pngFile, textChunk, tiff, xmpPacket, zlibStored } from './build';
import { crc32 } from './crc32';
import { orientationOf, placeOf, readTiff, TAG } from './exif';
import { inflate, stripPng } from './png';

const ascii = (value: string) => new TextEncoder().encode(value);
const EXIF = tiff({ ifd0: [[TAG.software, 2, 'Sample Editor 1.0']], gps: gpsEntries(38.7075, -9.1364) });

/** Every chunk: its type, and whether its CRC is right. */
function chunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Array<{ type: string; ok: boolean; bytes: Uint8Array }> = [];
  for (let p = 8; p + 12 <= bytes.length; ) {
    const length = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const ok = view.getUint32(p + 8 + length) === crc32(bytes.subarray(p + 4, p + 8 + length));
    out.push({ type, ok, bytes: bytes.subarray(p, p + 12 + length) });
    p += 12 + length;
  }
  return out;
}

describe('stripPng', () => {
  it('drops eXIf, every text chunk and tIME, and keeps every other chunk byte for byte', async () => {
    const iccp = pngChunk('iCCP', concat([ascii('ICC\0\0'), zlibStored(new Uint8Array([1, 2, 3]))]));
    const phys = pngChunk('pHYs', new Uint8Array([0, 0, 11, 19, 0, 0, 11, 19, 1]));
    const file = pngFile({
      before: [
        iccp,
        pngChunk('eXIf', EXIF),
        textChunk('Author', 'Sam Sample'),
        pngChunk('zTXt', concat([ascii('Comment\0\0'), zlibStored(ascii('Shot from my balcony'))])),
        pngChunk(
          'iTXt',
          concat([ascii('XML:com.adobe.xmp\0\0\0\0\0'), ascii(xmpPacket('photoshop:City="Lisbon"'))]),
        ),
        pngChunk(
          'iTXt',
          concat([
            ascii('parameters\0\x01\0en\0\0'),
            zlibStored(ascii('a cat in a hat, Steps: 20, Seed: 42')),
          ]),
        ),
        phys,
      ],
      after: [pngChunk('tIME', new Uint8Array([0x07, 0xea, 12, 1, 9, 41, 7]))],
    });
    const { clean, removed, kept, meta } = await stripPng(file);
    const left = chunks(clean ?? new Uint8Array());
    expect(left.map((chunk) => chunk.type)).toEqual(['IHDR', 'iCCP', 'pHYs', 'IDAT', 'IEND']);
    expect(left.every((chunk) => chunk.ok)).toBe(true);
    // Kept chunks are the original bytes.
    const original = chunks(file);
    for (const chunk of left)
      expect(chunk.bytes).toEqual(original.find((other) => other.type === chunk.type)?.bytes);
    expect(kept).toEqual(['Color profile']);
    expect(removed.map((block) => block.kind)).toEqual(['exif', 'text', 'xmp', 'time']);

    expect(meta.tiff && placeOf(meta.tiff.gps)?.lon).toBeCloseTo(-9.1364, 4);
    expect(meta.texts).toEqual([
      { key: 'Author', value: 'Sam Sample' },
      { key: 'Comment', value: 'Shot from my balcony' },
      { key: 'parameters', value: 'a cat in a hat, Steps: 20, Seed: 42' },
    ]);
    expect(meta.xmp?.props.get('photoshop:City')).toEqual(['Lisbon']);
    expect(meta.changed).toBe('2026-12-01T09:41:07Z');

    const again = await stripPng(clean ?? new Uint8Array());
    expect(again.removed).toEqual([]);
    expect(again.clean).toEqual(clean);
  });

  it("reads ImageMagick's hex Exif profile", async () => {
    const hex = [...concat([ascii('Exif\0\0'), EXIF])]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const value = `\nexif\n${String(EXIF.length + 6).padStart(8)}\n${hex.match(/.{1,72}/g)?.join('\n')}\n`;
    const { meta, removed } = await stripPng(
      pngFile({ before: [textChunk('Raw profile type exif', value)] }),
    );
    expect(removed.map((block) => block.kind)).toEqual(['exif']);
    expect(meta.tiff?.ifd0.get(TAG.software)).toBe('Sample Editor 1.0');
  });

  it('keeps a rotated photo upright with an eXIf chunk holding only the orientation', async () => {
    const rotated = tiff({ ifd0: [[TAG.orientation, 3, [8]]], gps: gpsEntries(1, 1) });
    const { clean, kept } = await stripPng(pngFile({ before: [pngChunk('eXIf', rotated)] }));
    const exif = chunks(clean ?? new Uint8Array()).find((chunk) => chunk.type === 'eXIf');
    expect(exif?.ok).toBe(true);
    const read = readTiff(exif?.bytes.subarray(8, -4) ?? new Uint8Array());
    expect(orientationOf(read)).toBe(8);
    expect(read?.gps.size).toBe(0);
    expect(kept).toEqual(['Orientation']);
  });

  it('drops what follows IEND and refuses a cut-off file', async () => {
    const file = pngFile();
    const zip = ascii('PK\x03\x04 a zip');
    const { clean, removed } = await stripPng(concat([file, zip]));
    expect(clean).toEqual(file);
    expect(removed).toEqual([{ kind: 'after', what: 'Data after the end of the photo', bytes: zip.length }]);
    await expect(stripPng(file.subarray(0, -12))).rejects.toThrow('cut off');
  });
});

describe('inflate', () => {
  it('inflates zlib data, stops at the limit and returns null for garbage', async () => {
    const big = new Uint8Array(5000).fill(65);
    expect(await inflate(zlibStored(big))).toEqual(big);
    expect((await inflate(zlibStored(big), 100))?.length).toBe(100);
    expect(await inflate(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});
