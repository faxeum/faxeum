// HEIC, HEIF and AVIF: the Exif and XMP live in items listed in the `meta` box (iinf names them, iloc says where
// their bytes are). The cleaner overwrites those bytes in place with an empty Exif and an empty XMP packet of the
// same length, and turns a Content Credentials box into an empty free box, so every box, offset and pixel stays
// exactly where it was. Layouts it can't prove it handles (items built from other items, data in another file,
// image sequences) are refused: no copy, a plain reason.
import { ascii, concat, PhotoError, Removals, type Stripped } from './blocks';
import { emptyExif, emptyTiff, mergeTiff, orientationOf, orientationTiff, readTiff, tiffIn } from './exif';
import { emptyMeta } from './fields';
import { readXmp } from './xmp';

interface Box {
  type: string;
  /** First byte of the box, of its payload, and one past its end. */
  start: number;
  body: number;
  end: number;
}

interface Item {
  type: string;
  contentType: string;
  encoding: string;
}

interface Location {
  method: number;
  dataReference: number;
  extents: Array<[offset: number, length: number]>;
}

const EMPTY_XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>';
// Content Credentials (C2PA) sit in a top-level uuid box with this id.
const C2PA_UUID = [
  0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81,
];
export const HEIF_REFUSED =
  "This file stores its details in a way Faxeum can't clean yet. Export it as a JPEG and drop that.";
const SEQUENCE =
  "This is an image sequence, like a burst or an animation. Faxeum can't clean those yet. Export the photo as a JPEG and drop that.";

function boxes(bytes: Uint8Array, view: DataView, from: number, to: number): Box[] {
  const out: Box[] = [];
  for (let p = from; p + 8 <= to; ) {
    let size = view.getUint32(p);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) break;
      size = view.getUint32(p + 8) * 2 ** 32 + view.getUint32(p + 12);
      header = 16;
    } else if (size === 0) size = to - p;
    if (size < header || p + size > to) throw new PhotoError('This file is cut off.');
    out.push({ type: ascii(bytes, p + 4, 4), start: p, body: p + header, end: p + size });
    p += size;
  }
  return out;
}

export function stripHeif(bytes: Uint8Array): Stripped {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = boxes(bytes, view, 0, bytes.length);
  const metaBox = top.find((box) => box.type === 'meta');
  if (!metaBox) throw new PhotoError('This file has no image information in it.');
  // meta is a full box: version and flags come before its children.
  const children = boxes(bytes, view, metaBox.body + 4, metaBox.end);
  const child = (type: string) => children.find((box) => box.type === type);

  const uint = (at: number, size: number) => {
    if (size === 0) return 0;
    if (size === 4) return view.getUint32(at);
    if (size === 8) return view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
    if (size === 2) return view.getUint16(at);
    throw new PhotoError('This file is damaged.');
  };
  const cstring = (at: number, end: number): [string, number] => {
    const stop = bytes.subarray(at, end).indexOf(0);
    const last = stop < 0 ? end : at + stop;
    return [new TextDecoder().decode(bytes.subarray(at, last)), Math.min(end, last + 1)];
  };

  const items = new Map<number, Item>();
  const iinf = child('iinf');
  if (iinf) {
    const version = bytes[iinf.body] ?? 0;
    for (const infe of boxes(bytes, view, iinf.body + (version === 0 ? 6 : 8), iinf.end)) {
      if (infe.type !== 'infe') continue;
      const v = bytes[infe.body] ?? 0;
      let p = infe.body + 4;
      const id = uint(p, v >= 3 ? 4 : 2);
      p += (v >= 3 ? 4 : 2) + 2;
      let type = '';
      if (v >= 2) {
        type = ascii(bytes, p, 4);
        p += 4;
      }
      [, p] = cstring(p, infe.end);
      let contentType = '';
      let encoding = '';
      if (v < 2 || type === 'mime') {
        [contentType, p] = cstring(p, infe.end);
        if (p < infe.end) [encoding] = cstring(p, infe.end);
        if (v < 2) type = 'mime';
      }
      items.set(id, { type, contentType, encoding });
    }
  }

  const locations = new Map<number, Location>();
  const iloc = child('iloc');
  if (iloc) {
    const v = bytes[iloc.body] ?? 0;
    let p = iloc.body + 4;
    const sizes = bytes[p] ?? 0;
    const more = bytes[p + 1] ?? 0;
    const offsetSize = sizes >> 4;
    const lengthSize = sizes & 15;
    const baseSize = more >> 4;
    const indexSize = v === 1 || v === 2 ? more & 15 : 0;
    p += 2;
    const count = uint(p, v < 2 ? 2 : 4);
    p += v < 2 ? 2 : 4;
    for (let i = 0; i < count && p < iloc.end; i++) {
      const id = uint(p, v < 2 ? 2 : 4);
      p += v < 2 ? 2 : 4;
      let method = 0;
      if (v === 1 || v === 2) {
        method = uint(p, 2) & 15;
        p += 2;
      }
      const dataReference = uint(p, 2);
      p += 2;
      const base = uint(p, baseSize);
      p += baseSize;
      const extentCount = uint(p, 2);
      p += 2;
      const extents: Location['extents'] = [];
      for (let e = 0; e < extentCount; e++) {
        p += indexSize;
        const offset = uint(p, offsetSize);
        p += offsetSize;
        const length = uint(p, lengthSize);
        p += lengthSize;
        extents.push([base + offset, length]);
      }
      if (p > iloc.end) throw new PhotoError('This file is damaged.');
      locations.set(id, { method, dataReference, extents });
    }
  }

  const idat = child('idat');
  const meta = emptyMeta();
  const removals = new Removals();
  const clean = bytes.slice();
  const kept = new Set<string>();
  let problem: string | null = top.some((box) => box.type === 'moov') ? SEQUENCE : null;

  // The box becomes a free box of the same size, all zeros, so no offset moves.
  for (const box of top)
    if (box.type === 'uuid' && C2PA_UUID.every((byte, i) => bytes[box.body + i] === byte)) {
      removals.add('credentials', box.end - box.start);
      clean.set([0x66, 0x72, 0x65, 0x65], box.start + 4);
      clean.fill(0, box.body, box.end);
    }

  for (const [id, item] of items) {
    const exif = item.type === 'Exif';
    const xmp = item.type === 'mime' && /xmp|rdf\+xml/i.test(item.contentType);
    if (!exif && !xmp) continue;
    const location = locations.get(id);
    // Method 0: offsets in this file. Method 1: offsets inside idat. Method 2 (built from other items) is refused.
    const source =
      location?.dataReference === 0 && location.method === 0
        ? { start: 0, end: bytes.length }
        : location?.dataReference === 0 && location.method === 1 && idat
          ? { start: idat.body, end: idat.end }
          : null;
    const spans = (location?.extents ?? []).map(([offset, length]) => {
      const start = source ? source.start + offset : -1;
      const end = length === 0 && source ? source.end : start + length;
      return [start, end] as const;
    });
    const length = spans.reduce((sum, [start, end]) => sum + end - start, 0);
    if (
      !source ||
      length > source.end - source.start ||
      spans.some(([start, end]) => start < source.start || end > source.end || end < start)
    ) {
      problem = HEIF_REFUSED;
      removals.add(exif ? 'exif' : 'xmp', 0);
      continue;
    }
    const payload = concat(spans.map(([start, end]) => bytes.subarray(start, end)));
    const total = payload.length;
    const tiff = exif ? readTiff(tiffIn(payload.subarray(4)) ?? new Uint8Array()) : null;
    const packet = !exif && !item.encoding ? readXmp(new TextDecoder().decode(payload)) : null;
    // Items already emptied (a clean copy dropped again, or zeros where an empty TIFF didn't fit) are not
    // reported a second time.
    const emptied = exif
      ? emptyExif(tiff) || payload.every((byte) => byte === 0)
      : packet && !packet.props.size && !packet.history.length;
    if (!emptied) removals.add(exif ? 'exif' : 'xmp', total);

    // The replacement has the same length: a valid empty Exif (a 4-byte offset, then a TIFF), or an empty XMP
    // packet padded with spaces. Too short for either, or compressed XMP: zeros.
    const fill = new Uint8Array(total);
    if (exif) {
      meta.tiff = mergeTiff(meta.tiff, tiff);
      // HEIF readers turn the photo by its irot property; the orientation stays in Exif too, for those that don't.
      const orientation = orientationOf(tiff);
      const block = orientation ? orientationTiff(orientation) : emptyTiff();
      if (total >= 4 + block.length) fill.set(block, 4);
      if (orientation && total >= 4 + block.length) kept.add('Orientation');
    } else if (packet) {
      meta.xmp = packet;
      if (total >= EMPTY_XMP.length) {
        fill.fill(0x20);
        fill.set(new TextEncoder().encode(EMPTY_XMP));
      }
    }
    let at = 0;
    for (const [start, end] of spans) {
      clean.set(fill.subarray(at, at + end - start), start);
      at += end - start;
    }
  }

  return { meta, removed: removals.list, kept: [...kept], clean: problem ? null : clean, problem };
}
