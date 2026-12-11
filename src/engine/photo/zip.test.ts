import { describe, expect, it } from 'vitest';
import { readStoredZip } from './build';
import { crc32 } from './crc32';
import { uniqueNames, zipStored } from './zip';

describe('crc32', () => {
  it('matches the standard check value, and continues over parts', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
    expect(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4)))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('zipStored', () => {
  it('writes stored entries with CRC-32 and UTF-8 names that read back byte for byte', async () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]);
    const b = new TextEncoder().encode('São Paulo at night');
    const zip = zipStored([
      { name: 'IMG_1-clean.jpg', data: new Blob([a]), crc: crc32(a) },
      { name: 'Café-clean.png', data: new Blob([b]), crc: crc32(b) },
      { name: 'img_1-clean.jpg', data: new Blob([b]), crc: crc32(b) },
    ]);
    expect(zip.type).toBe('application/zip');
    const entries = readStoredZip(new Uint8Array(await zip.arrayBuffer()));
    expect(entries.map((entry) => entry.name)).toEqual([
      'IMG_1-clean.jpg',
      'Café-clean.png',
      'img_1-clean (2).jpg',
    ]);
    expect(entries[0]?.data).toEqual(a);
    expect(entries[1]?.data).toEqual(b);
    for (const entry of entries) {
      expect(entry.flags & 0x0800).toBe(0x0800);
      expect(crc32(entry.data)).toBe(entry.crc);
      expect(entry.localCrc).toBe(entry.crc);
    }
  });

  it('writes an empty archive and refuses more entries than a ZIP holds', () => {
    expect(zipStored([]).size).toBe(22);
    const many = Array.from({ length: 0x10000 }, () => ({ name: 'a', data: new Blob(), crc: 0 }));
    expect(() => zipStored(many)).toThrow(RangeError);
  });
});

describe('uniqueNames', () => {
  it('numbers repeats the way a file manager would, ignoring case', () => {
    expect(uniqueNames(['a.jpg', 'a.jpg', 'A.jpg', 'b', 'b', 'a (2).jpg'])).toEqual([
      'a.jpg',
      'a (2).jpg',
      'A (3).jpg',
      'b',
      'b (2)',
      'a (2) (2).jpg',
    ]);
  });
});
