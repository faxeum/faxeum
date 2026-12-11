// A ZIP reader over a File or Blob that reads only what it needs: the end of the file, the central directory,
// then the entries asked for, each with Blob.slice. Nothing reads the whole archive into memory, so a 2 GB
// export opens as fast as a small one. Deflate goes through the browser's own DecompressionStream.

/** A problem with a dropped file, worded for the person. Safe to show and to post from a Worker. */
export class ExportError extends Error {
  readonly code: 'incomplete' | 'damaged' | 'split' | 'unsupported' | 'unreadable';
  constructor(code: ExportError['code'], message: string) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}

export const INCOMPLETE = 'This ZIP is incomplete. Download it again.';
const DAMAGED = 'This ZIP is damaged: its list of files is unreadable. Download it again.';
const MOVED = "This ZIP is damaged: its files aren't where its index says. Download it again.";

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflate; anything else can't be read here. */
  method: number;
  encrypted: boolean;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
// The end record (22 bytes) plus the longest comment it can carry, plus the ZIP64 locator before it.
const MAX_TAIL = 22 + 0xffff + 20;

const bytesOf = async (blob: Blob, start: number, end: number) =>
  new DataView(await blob.slice(start, end).arrayBuffer());

const STEP = 1 << 20;

/**
 * A range of a Blob as a stream, read one slice at a time and only when the reader asks. Blob.stream() is not
 * used: WebKit's gives up on a file of 100 MB or so once the reader falls behind ("Too much data buffered").
 */
export function sliceStream(blob: Blob, start = 0, end = blob.size): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = start;
  const stop = Math.min(end, blob.size);
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      if (at >= stop) return controller.close();
      const next = Math.min(stop, at + STEP);
      const bytes = new Uint8Array(await blob.slice(at, next).arrayBuffer());
      at = next;
      controller.enqueue(bytes);
    },
  });
}
const u64 = (view: DataView, at: number) => Number(view.getBigUint64(at, true));
const utf8 = new TextDecoder();

/** The archive's entries, from its central directory. Throws ExportError when the end of the file is missing. */
export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, blob.size - MAX_TAIL);
  const tail = await bytesOf(blob, tailStart, blob.size);
  // The end record is the last thing in the file, so a download that stopped early has none.
  let at = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD && i + 22 + tail.getUint16(i + 20, true) <= tail.byteLength) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ExportError('incomplete', INCOMPLETE);

  let disk = tail.getUint16(at + 4, true);
  let cdDisk = tail.getUint16(at + 6, true);
  let cdSize = tail.getUint32(at + 12, true);
  let cdOffset = tail.getUint32(at + 16, true);
  // ZIP64: a locator right before the end record points to the record that holds the real values.
  if (at >= 20 && tail.getUint32(at - 20, true) === ZIP64_LOCATOR) {
    const recordAt = u64(tail, at - 12);
    const record = await bytesOf(blob, recordAt, recordAt + 56);
    if (record.byteLength < 56 || record.getUint32(0, true) !== ZIP64_EOCD)
      throw new ExportError('damaged', DAMAGED);
    disk = record.getUint32(16, true);
    cdDisk = record.getUint32(20, true);
    cdSize = u64(record, 40);
    cdOffset = u64(record, 48);
  }
  if (disk !== 0 || cdDisk !== 0)
    throw new ExportError(
      'split',
      'This ZIP is one part of a split archive. Join the parts with an unzip tool first.',
    );
  if (cdOffset + cdSize > tailStart + at) throw new ExportError('incomplete', INCOMPLETE);

  const cd = await bytesOf(blob, cdOffset, cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === CENTRAL; ) {
    const flags = cd.getUint16(p + 8, true);
    const nameLength = cd.getUint16(p + 28, true);
    const extraLength = cd.getUint16(p + 30, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    let offset = cd.getUint32(p + 42, true);
    // The ZIP64 extra field holds, in this order, only the values the header maxed out.
    for (let x = p + 46 + nameLength, end = x + extraLength; x + 4 <= end; ) {
      const length = cd.getUint16(x + 2, true);
      if (cd.getUint16(x, true) === 0x0001) {
        let field = x + 4;
        const next = () => {
          field += 8;
          return field <= x + 4 + length ? u64(cd, field - 8) : 0;
        };
        if (size === 0xffffffff) size = next();
        if (compressedSize === 0xffffffff) compressedSize = next();
        if (offset === 0xffffffff) offset = next();
      }
      x += 4 + length;
    }
    entries.push({
      name: utf8.decode(new Uint8Array(cd.buffer, p + 46, nameLength)),
      method: cd.getUint16(p + 10, true),
      encrypted: (flags & 1) === 1,
      compressedSize,
      size,
      offset,
    });
    p += 46 + nameLength + extraLength + cd.getUint16(p + 32, true);
  }
  if (!entries.length && cdSize > 0) throw new ExportError('damaged', DAMAGED);
  return entries;
}

/** The entry's bytes as a stream, unpacked on the way. Only this entry's range of the file is read. */
export async function openEntry(blob: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  const head = await bytesOf(blob, entry.offset, entry.offset + 30);
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new ExportError('damaged', MOVED);
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  // encrypted first: a stored entry's bytes are still scrambled
  if (entry.encrypted || (entry.method !== 0 && entry.method !== 8))
    throw new ExportError('unsupported', `${entry.name} is packed in a way this browser can't unpack.`);
  const raw = sliceStream(blob, start, start + entry.compressedSize);
  if (entry.method === 0) return raw;
  try {
    return raw.pipeThrough(new DecompressionStream('deflate-raw'));
  } catch {
    throw new ExportError(
      'unsupported',
      "This browser can't unpack ZIP files. Update it, or unzip the export and drop the JSON file.",
    );
  }
}
