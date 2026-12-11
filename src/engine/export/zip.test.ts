import { describe, expect, test, vi } from 'vitest';
import { cutOff, makeZip } from '../../../e2e/fixtures/export';
import { ExportError, INCOMPLETE, listZip, openEntry, sliceStream, type ZipEntry } from './zip';

const text = async (blob: Blob, entry: ZipEntry | undefined) => {
  if (!entry) throw new Error('no such entry');
  return new Response(await openEntry(blob, entry)).text();
};
const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
const LONG = JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ i, text: `message ${i} `.repeat(20) })));

/** A Blob that records every range read from it. */
class Spy extends Blob {
  read = 0;
  override slice(start = 0, end = this.size, type?: string): Blob {
    this.read += Math.min(end, this.size) - start;
    return super.slice(start, end, type);
  }
}

describe('listZip and openEntry', () => {
  test('stored and deflated entries, folders and UTF-8 names', async () => {
    const zip = blob(
      await makeZip([
        { name: 'conversations.json', data: LONG },
        { name: 'Takeout/Mi actividad/Apps de Gemini/MiActividad.json', data: '[]', method: 'store' },
        { name: 'notes/日本語.txt', data: 'hello' },
      ]),
    );
    const entries = await listZip(zip);
    expect(entries.map((entry) => entry.name)).toEqual([
      'conversations.json',
      'Takeout/Mi actividad/Apps de Gemini/MiActividad.json',
      'notes/日本語.txt',
    ]);
    expect(entries.map((entry) => entry.method)).toEqual([8, 0, 8]);
    expect(entries[0]?.size).toBe(new TextEncoder().encode(LONG).length);
    expect(entries[0]?.compressedSize).toBeLessThan(entries[0]?.size ?? 0);
    expect(await text(zip, entries[0])).toBe(LONG);
    expect(await text(zip, entries[1])).toBe('[]');
    expect(await text(zip, entries[2])).toBe('hello');
  });

  test('reads only the end, the list of files and the entry asked for', async () => {
    const filler = new Uint8Array(400_000).map((_, i) => (i * 7919) % 251);
    const spy = new Spy([
      new Uint8Array(
        await makeZip([
          { name: 'photos/big.bin', data: filler, method: 'store' },
          { name: 'conversations.json', data: '[{"a":1}]' },
        ]),
      ),
    ]);
    const entries = await listZip(spy);
    expect(await text(spy, entries[1])).toBe('[{"a":1}]');
    // The tail read is at most 64 KB; the 400 KB entry is never touched.
    expect(spy.read).toBeLessThan(70_000);
  });

  test('sliceStream reads a range slice by slice, never through Blob.stream()', async () => {
    const stream = vi.spyOn(Blob.prototype, 'stream');
    const bytes = new Uint8Array(2_500_000).map((_, i) => i % 251);
    const read = async (start: number, end: number) =>
      new Uint8Array(await new Response(sliceStream(new Blob([bytes]), start, end)).arrayBuffer());
    const middle = await read(100, 2_400_000);
    expect(middle.length).toBe(2_399_900);
    expect(middle.every((b, i) => b === (i + 100) % 251)).toBe(true);
    // a range that claims more than the file holds ends with the file
    expect((await read(2_499_000, 9_000_000)).length).toBe(1000);
    expect(stream).not.toHaveBeenCalled();
    stream.mockRestore();
  });

  test('ZIP64: the end record, the locator and the extra fields', async () => {
    const zip = blob(
      await makeZip(
        [
          { name: 'a.json', data: '[1,2,3]' },
          { name: 'b.json', data: LONG, method: 'store' },
        ],
        { zip64: true },
      ),
    );
    const entries = await listZip(zip);
    expect(entries.map((entry) => [entry.name, entry.size])).toEqual([
      ['a.json', 7],
      ['b.json', LONG.length],
    ]);
    expect(entries[1]?.offset).toBeGreaterThan(0);
    expect(await text(zip, entries[0])).toBe('[1,2,3]');
    expect(await text(zip, entries[1])).toBe(LONG);
  });

  test('sizes written after the data, and a comment at the end of the file', async () => {
    const zip = blob(
      await makeZip([{ name: 'conversations.json', data: LONG, descriptor: true }], {
        comment: 'made by a zipper',
      }),
    );
    const [entry] = await listZip(zip);
    expect(await text(zip, entry)).toBe(LONG);
  });

  test('encrypted entries and unknown methods are listed as such, and never unpacked', async () => {
    const zip = blob(
      await makeZip([
        { name: 'locked.json', data: '[]', method: 'store', encrypted: true },
        { name: 'bzip2.json', data: '[]', method: 12 },
      ]),
    );
    const [locked, bzip2] = await listZip(zip);
    expect(locked).toMatchObject({ encrypted: true, method: 0 });
    expect(bzip2).toMatchObject({ encrypted: false, method: 12 });
    await expect(openEntry(zip, bzip2 as ZipEntry)).rejects.toBeInstanceOf(ExportError);
    // stored, but its bytes are scrambled: never handed over as if they were the file
    await expect(openEntry(zip, locked as ZipEntry)).rejects.toBeInstanceOf(ExportError);
  });

  test('a download that stopped early is incomplete, wherever it stopped', async () => {
    const whole = await makeZip([{ name: 'conversations.json', data: LONG }]);
    for (const keep of [0.1, 0.5, 0.9, 0.99]) {
      const error = await listZip(blob(cutOff(whole, keep))).catch((problem: unknown) => problem);
      expect(error).toBeInstanceOf(ExportError);
      expect(error).toMatchObject({ code: 'incomplete', message: INCOMPLETE });
    }
    expect(INCOMPLETE).toBe('This ZIP is incomplete. Download it again.');
    // Its last 22 bytes cut: the end record is gone even though everything else is there.
    await expect(listZip(blob(whole.slice(0, -22)))).rejects.toMatchObject({ code: 'incomplete' });
  });

  test("entries that aren't where the list of files says are damaged, in words that say so", async () => {
    const zip = blob(await makeZip([{ name: 'conversations.json', data: LONG }]));
    const [entry] = await listZip(zip);
    // the list itself reads fine, so "its list of files is unreadable" would be wrong
    await expect(
      openEntry(zip, { ...(entry as ZipEntry), offset: (entry?.offset ?? 0) + 7 }),
    ).rejects.toMatchObject({
      code: 'damaged',
      message: "This ZIP is damaged: its files aren't where its index says. Download it again.",
    });
  });

  test('an empty archive has no entries', async () => {
    expect(await listZip(blob(await makeZip([])))).toEqual([]);
  });
});
