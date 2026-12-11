// Builders for photos made in code: the unit tests, the e2e and the page's sample use them, so no photo (and no
// real location) is ever committed. tinyJpeg and pngFile make images a browser can decode; the rest make the
// containers around them byte by byte.
import { concat } from './blocks';
import { crc32 } from './crc32';

const ascii = (value: string) => new TextEncoder().encode(value);
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

// ---------- TIFF / Exif ----------

/** A TIFF entry: tag, type (2 ASCII, 1 BYTE, 3 SHORT, 4 LONG, 5 RATIONAL as flat [num, den, …], 7 UNDEFINED), value. */
export type Entry = [tag: number, type: number, value: string | number[] | Uint8Array];

export interface TiffSpec {
  ifd0?: Entry[];
  exif?: Entry[];
  gps?: Entry[];
  /** A preview image, stored through IFD1. */
  thumbnail?: Uint8Array;
  littleEndian?: boolean;
}

function encode(type: number, value: Entry[2], le: boolean): { count: number; bytes: Uint8Array } {
  if (type === 2) {
    const bytes = ascii(`${value}\0`);
    return { count: bytes.length, bytes };
  }
  if (value instanceof Uint8Array) return { count: value.length, bytes: value };
  const numbers = typeof value === 'string' ? [] : value;
  const size = type === 3 ? 2 : type === 1 || type === 7 ? 1 : 4;
  const bytes = new Uint8Array(numbers.length * size);
  const view = new DataView(bytes.buffer);
  numbers.forEach((n, i) => {
    if (size === 1) bytes[i] = n;
    else if (size === 2) view.setUint16(i * 2, n, le);
    else if (type === 9 || type === 10) view.setInt32(i * 4, n, le);
    else view.setUint32(i * 4, n, le);
  });
  return { count: type === 5 || type === 10 ? numbers.length / 2 : numbers.length, bytes };
}

const ifdSize = (entries: Entry[], le: boolean) =>
  2 +
  entries.length * 12 +
  4 +
  entries.reduce((sum, [, type, value]) => {
    const { bytes } = encode(type, value, le);
    return sum + (bytes.length > 4 ? bytes.length + (bytes.length % 2) : 0);
  }, 0);

/** A TIFF block with IFD0, and the Exif, GPS and IFD1 (preview) directories it points to. */
export function tiff(spec: TiffSpec): Uint8Array {
  const le = spec.littleEndian ?? false;
  const sorted = (entries: Entry[] = []) => [...entries].sort((a, b) => a[0] - b[0]);
  const exif = sorted(spec.exif);
  const gps = sorted(spec.gps);
  const ifd1: Entry[] = spec.thumbnail
    ? [
        [0x0201, 4, [0]],
        [0x0202, 4, [spec.thumbnail.length]],
      ]
    : [];
  const pointers: Entry[] = [
    ...(exif.length ? [[0x8769, 4, [0]] as Entry] : []),
    ...(gps.length ? [[0x8825, 4, [0]] as Entry] : []),
  ];
  const at0 = 8;
  const atExif = at0 + ifdSize(sorted([...(spec.ifd0 ?? []), ...pointers]), le);
  const atGps = atExif + (exif.length ? ifdSize(exif, le) : 0);
  const at1 = atGps + (gps.length ? ifdSize(gps, le) : 0);
  const atThumb = at1 + (ifd1.length ? ifdSize(ifd1, le) : 0);
  const ifd0 = sorted([
    ...(spec.ifd0 ?? []),
    ...(exif.length ? [[0x8769, 4, [atExif]] as Entry] : []),
    ...(gps.length ? [[0x8825, 4, [atGps]] as Entry] : []),
  ]);
  if (spec.thumbnail) ifd1[0] = [0x0201, 4, [atThumb]];

  const out = new Uint8Array(atThumb + (spec.thumbnail?.length ?? 0));
  const view = new DataView(out.buffer);
  out.set(le ? [0x49, 0x49] : [0x4d, 0x4d]);
  view.setUint16(2, 42, le);
  view.setUint32(4, at0, le);
  const write = (at: number, entries: Entry[], next: number) => {
    view.setUint16(at, entries.length, le);
    let data = at + 2 + entries.length * 12 + 4;
    entries.forEach(([tag, type, value], i) => {
      const entry = at + 2 + i * 12;
      const { count, bytes } = encode(type, value, le);
      view.setUint16(entry, tag, le);
      view.setUint16(entry + 2, type, le);
      view.setUint32(entry + 4, count, le);
      if (bytes.length <= 4) out.set(bytes, entry + 8);
      else {
        view.setUint32(entry + 8, data, le);
        out.set(bytes, data);
        data += bytes.length + (bytes.length % 2);
      }
    });
    view.setUint32(at + 2 + entries.length * 12, next, le);
  };
  write(at0, ifd0, ifd1.length ? at1 : 0);
  if (exif.length) write(atExif, exif, 0);
  if (gps.length) write(atGps, gps, 0);
  if (ifd1.length) write(at1, ifd1, 0);
  if (spec.thumbnail) out.set(spec.thumbnail, atThumb);
  return out;
}

/** GPS directory entries for a position in decimal degrees, as degrees, minutes and hundredths of seconds. */
export function gpsEntries(lat: number, lon: number): Entry[] {
  const dms = (value: number) => {
    const abs = Math.abs(value);
    const deg = Math.floor(abs);
    const min = Math.floor((abs - deg) * 60);
    const sec = Math.round(((abs - deg) * 60 - min) * 60 * 100);
    return [deg, 1, min, 1, sec, 100];
  };
  return [
    [0x0000, 1, new Uint8Array([2, 3, 0, 0])],
    [0x0001, 2, lat < 0 ? 'S' : 'N'],
    [0x0002, 5, dms(lat)],
    [0x0003, 2, lon < 0 ? 'W' : 'E'],
    [0x0004, 5, dms(lon)],
  ];
}

// ---------- XMP ----------

const NAMESPACES = {
  xmp: 'http://ns.adobe.com/xap/1.0/',
  xmpMM: 'http://ns.adobe.com/xap/1.0/mm/',
  stEvt: 'http://ns.adobe.com/xap/1.0/sType/ResourceEvent#',
  dc: 'http://purl.org/dc/elements/1.1/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  exif: 'http://ns.adobe.com/exif/1.0/',
  aux: 'http://ns.adobe.com/exif/1.0/aux/',
  tiff: 'http://ns.adobe.com/tiff/1.0/',
};

/** A whole XMP packet around one rdf:Description with the given attributes and child elements. */
export function xmpPacket(attributes: string, children = ''): string {
  const xmlns = Object.entries(NAMESPACES)
    .map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`)
    .join('');
  return (
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    `<rdf:Description rdf:about=""${xmlns} ${attributes}>${children}</rdf:Description>` +
    '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  );
}

// ---------- JPEG ----------

/** A marker segment: FF, marker, a 2-byte length, the body. */
export const segment = (marker: number, body: Uint8Array) =>
  concat([new Uint8Array([0xff, marker, ...u16(body.length + 2)]), body]);
export const exifSegment = (block: Uint8Array) => segment(0xe1, concat([ascii('Exif\0\0'), block]));
export const xmpSegment = (packet: string) => segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0${packet}`));
export const jfifSegment = () =>
  segment(0xe0, new Uint8Array([...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]));

/**
 * A grayscale baseline JPEG any browser decodes: flat 8x8 blocks of one gray level, quantization 1, a two-code DC
 * table and an end-of-block AC table. `segments` go right after SOI, `after` past EOI.
 */
export function tinyJpeg({
  width = 16,
  height = 16,
  segments = [],
  after,
}: {
  width?: number;
  height?: number;
  segments?: Uint8Array[];
  after?: Uint8Array;
} = {}): Uint8Array {
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8);
  const dc = (160 - 128) * 8;
  const category = Math.floor(Math.log2(dc)) + 1;
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  // First block: DC code "10", the difference in `category` bits, EOB "0". Then: DC difference 0 "0", EOB "0".
  put(0b10, 2);
  put(dc, category);
  put(0, 1);
  for (let i = 1; i < blocks; i++) put(0, 2);
  while (bits.length % 8) bits.push(1);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    const byte = bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0);
    data.push(byte);
    if (byte === 0xff) data.push(0);
  }
  const lengths = (counts: number[]) => [...counts, ...new Array(16 - counts.length).fill(0)];
  return concat([
    new Uint8Array([0xff, 0xd8]),
    ...segments,
    segment(0xdb, new Uint8Array([0x00, ...new Array(64).fill(1)])),
    segment(0xc0, new Uint8Array([8, ...u16(height), ...u16(width), 1, 1, 0x11, 0])),
    segment(0xc4, new Uint8Array([0x00, ...lengths([1, 1]), 0, category])),
    segment(0xc4, new Uint8Array([0x10, ...lengths([1]), 0x00])),
    segment(0xda, new Uint8Array([1, 1, 0x00, 0, 63, 0])),
    new Uint8Array(data),
    new Uint8Array([0xff, 0xd9]),
    after ?? new Uint8Array(),
  ]);
}

/** Puts segments into a JPEG after SOI, and after its JFIF segment when it has one. */
export function insertSegments(jpeg: Uint8Array, segments: Uint8Array[]): Uint8Array {
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + ((jpeg[4] ?? 0) << 8) + (jpeg[5] ?? 0) : 2;
  return concat([jpeg.subarray(0, at), ...segments, jpeg.subarray(at)]);
}

// ---------- PNG ----------

/** A zlib stream of stored (uncompressed) deflate blocks: valid for every inflater, no compressor needed. */
export function zlibStored(data: Uint8Array): Uint8Array {
  const parts: number[] = [0x78, 0x01];
  for (let at = 0; at < data.length || at === 0; at += 0xffff) {
    const piece = data.subarray(at, at + 0xffff);
    const last = at + 0xffff >= data.length;
    parts.push(
      last ? 1 : 0,
      piece.length & 0xff,
      piece.length >> 8,
      ~piece.length & 0xff,
      (~piece.length >> 8) & 0xff,
    );
    parts.push(...piece);
    if (last) break;
  }
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return new Uint8Array([...parts, ...u32(((b << 16) | a) >>> 0)]);
}

export const pngChunk = (type: string, data: Uint8Array) => {
  const body = concat([ascii(type), data]);
  return concat([new Uint8Array(u32(data.length)), body, new Uint8Array(u32(crc32(body)))]);
};

export const textChunk = (key: string, value: string) => pngChunk('tEXt', ascii(`${key}\0${value}`));

/** A gray PNG any browser decodes. `before` chunks go ahead of IDAT, `after` chunks behind it. */
export function pngFile({
  width = 2,
  height = 2,
  before = [],
  after = [],
}: {
  width?: number;
  height?: number;
  before?: Uint8Array[];
  after?: Uint8Array[];
} = {}): Uint8Array {
  const header = new Uint8Array([...u32(width), ...u32(height), 8, 0, 0, 0, 0]);
  const rows = new Uint8Array(height * (width + 1)).fill(0x80);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    ...before,
    pngChunk('IDAT', zlibStored(rows)),
    ...after,
    pngChunk('IEND', new Uint8Array()),
  ]);
}

// ---------- WebP ----------

export function webpChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, data.length, true);
  return concat([ascii(fourcc), size, data, new Uint8Array(data.length % 2)]);
}

/** A VP8X chunk: flags (0x20 ICC, 0x10 alpha, 0x08 EXIF, 0x04 XMP, 0x02 animation) and the canvas size. */
export function vp8x(flags: number, width = 1, height = 1): Uint8Array {
  const w = width - 1;
  const h = height - 1;
  return webpChunk(
    'VP8X',
    new Uint8Array([flags, 0, 0, 0, w & 0xff, (w >> 8) & 0xff, w >> 16, h & 0xff, (h >> 8) & 0xff, h >> 16]),
  );
}

export function webpFile(chunks: Uint8Array[]): Uint8Array {
  const body = concat([ascii('WEBP'), ...chunks]);
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, body.length, true);
  return concat([ascii('RIFF'), size, body]);
}

// ---------- HEIF ----------

export const box = (type: string, ...parts: Uint8Array[]) => {
  const body = concat(parts);
  return concat([new Uint8Array(u32(8 + body.length)), ascii(type), body]);
};
const fullBox = (type: string, version: number, ...parts: Uint8Array[]) =>
  box(type, new Uint8Array([version, 0, 0, 0]), ...parts);

export interface HeifItem {
  id: number;
  /** 'Exif', 'mime' (with contentType) or an image type such as 'hvc1'. */
  type: string;
  contentType?: string;
  data: Uint8Array;
  /** Stored inside the meta box's idat (construction method 1) instead of mdat. */
  inIdat?: boolean;
  /** Split the data into this many extents, with other bytes between them. */
  extents?: number;
  /** Write this construction method instead (2 = built from other items, which the cleaner refuses). */
  method?: number;
}

export interface HeifSpec {
  brand?: string;
  items: HeifItem[];
  ilocVersion?: 0 | 1 | 2;
  /** Bytes per offset and length in iloc: 4 or 8. */
  offsetSize?: 4 | 8;
  /** Write iloc offsets relative to a base offset at the start of mdat. */
  baseOffset?: boolean;
  /** More top-level boxes, after mdat. */
  extra?: Uint8Array[];
}

const GAP = ascii('GAP!');

/** A HEIF container: ftyp, meta (hdlr, pitm, iinf, iloc, idat) and mdat. Offsets are worked out in two passes. */
export function heifFile(spec: HeifSpec): Uint8Array {
  const brand = spec.brand ?? 'heic';
  const v = spec.ilocVersion ?? 1;
  const size = spec.offsetSize ?? 4;
  const num = (n: number, bytes: number) =>
    bytes === 8 ? [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)] : bytes === 4 ? u32(n) : u16(n);
  const ftyp = box('ftyp', ascii(brand), new Uint8Array(4), ascii('mif1'), ascii(brand));

  // Each item's extents: where its pieces go, in mdat or idat, with a gap between pieces.
  const pieces = (item: HeifItem) => {
    const n = Math.max(1, item.extents ?? 1);
    const step = Math.ceil(item.data.length / n);
    return Array.from({ length: n }, (_, i) => item.data.subarray(i * step, (i + 1) * step));
  };
  const layout = (store: HeifItem[]) => {
    const parts: Uint8Array[] = [];
    const where = new Map<number, Array<[number, number]>>();
    let at = 0;
    for (const item of store) {
      const spans: Array<[number, number]> = [];
      for (const piece of pieces(item)) {
        spans.push([at, piece.length]);
        parts.push(piece, GAP);
        at += piece.length + GAP.length;
      }
      where.set(item.id, spans);
    }
    return { bytes: concat(parts), where };
  };
  const inMdat = layout(spec.items.filter((item) => !item.inIdat));
  const inIdat = layout(spec.items.filter((item) => item.inIdat));

  const build = (mdatStart: number) => {
    const infes = spec.items.map((item) =>
      fullBox(
        'infe',
        2,
        new Uint8Array([...u16(item.id), 0, 0]),
        ascii(item.type),
        new Uint8Array([0]),
        item.type === 'mime' ? ascii(`${item.contentType ?? ''}\0`) : new Uint8Array(),
      ),
    );
    const iinf = fullBox('iinf', 0, new Uint8Array(u16(spec.items.length)), ...infes);
    const idBytes = v === 2 ? 4 : 2;
    const entries = spec.items.map((item) => {
      const spans = (item.inIdat ? inIdat : inMdat).where.get(item.id) ?? [];
      const base = !item.inIdat && spec.baseOffset ? mdatStart : 0;
      const start = item.inIdat ? 0 : mdatStart;
      return new Uint8Array([
        ...num(item.id, idBytes),
        ...(v >= 1 ? u16(item.method ?? (item.inIdat ? 1 : 0)) : []),
        ...u16(0),
        ...(spec.baseOffset ? num(base, size) : []),
        ...u16(spans.length),
        ...spans.flatMap(([offset, length]) => [...num(start + offset - base, size), ...num(length, size)]),
      ]);
    });
    const iloc = fullBox(
      'iloc',
      v,
      new Uint8Array([(size << 4) | size, (spec.baseOffset ? size : 0) << 4]),
      new Uint8Array(num(spec.items.length, idBytes)),
      ...entries,
    );
    const hdlr = fullBox('hdlr', 0, new Uint8Array(4), ascii('pict'), new Uint8Array(13));
    const pitm = fullBox('pitm', 0, new Uint8Array(u16(spec.items[0]?.id ?? 1)));
    const idat = inIdat.bytes.length ? box('idat', inIdat.bytes) : new Uint8Array();
    return fullBox('meta', 0, hdlr, pitm, iinf, iloc, idat);
  };
  const meta = build(ftyp.length + build(0).length + 8);
  return concat([ftyp, meta, box('mdat', inMdat.bytes), ...(spec.extra ?? [])]);
}

// ---------- ZIP ----------

/** Reads a stored ZIP back through its central directory: each entry's name, flags, CRC and bytes. */
export function readStoredZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  if (view.getUint32(end, true) !== 0x06054b50) throw new Error('No end of central directory.');
  let p = view.getUint32(end + 16, true);
  return Array.from({ length: view.getUint16(end + 10, true) }, () => {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Bad central directory entry.');
    const nameLength = view.getUint16(p + 28, true);
    const local = view.getUint32(p + 42, true);
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error('Bad local header.');
    const start = local + 30 + view.getUint16(local + 26, true);
    const entry = {
      name: new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      flags: view.getUint16(p + 8, true),
      crc: view.getUint32(p + 16, true),
      localCrc: view.getUint32(local + 14, true),
      data: bytes.subarray(start, start + view.getUint32(p + 20, true)),
    };
    p += 46 + nameLength;
    return entry;
  });
}
