// A TIFF reader for Exif, and the two tiny TIFFs the cleaner writes. Everything is bounds-checked: the bytes
// come from whatever file someone dropped, so a broken offset ends that directory, never the read.

/** Text for ASCII tags, numbers for numeric ones (rationals as fractions), raw bytes for the rest. */
export type TagValue = string | number[] | Uint8Array;
export type Ifd = Map<number, TagValue>;

export interface Tiff {
  ifd0: Ifd;
  exif: Ifd;
  gps: Ifd;
  /** Byte size of the preview image stored in IFD1, 0 when there is none. */
  thumbnail: number;
}

export const TAG = {
  description: 0x010e,
  make: 0x010f,
  model: 0x0110,
  orientation: 0x0112,
  software: 0x0131,
  dateTime: 0x0132,
  artist: 0x013b,
  hostComputer: 0x013c,
  copyright: 0x8298,
  exifIfd: 0x8769,
  gpsIfd: 0x8825,
  xpTitle: 0x9c9b,
  xpComment: 0x9c9c,
  xpAuthor: 0x9c9d,
  xpKeywords: 0x9c9e,
  xpSubject: 0x9c9f,
  // Exif IFD
  dateTimeOriginal: 0x9003,
  dateTimeDigitized: 0x9004,
  offsetTime: 0x9010,
  offsetTimeOriginal: 0x9011,
  offsetTimeDigitized: 0x9012,
  makerNote: 0x927c,
  userComment: 0x9286,
  imageUniqueId: 0xa420,
  ownerName: 0xa430,
  bodySerial: 0xa431,
  lensMake: 0xa433,
  lensModel: 0xa434,
  lensSerial: 0xa435,
  // IFD1
  thumbOffset: 0x0201,
  thumbLength: 0x0202,
} as const;

export const GPS_TAG = {
  latRef: 0x01,
  lat: 0x02,
  lonRef: 0x03,
  lon: 0x04,
  altRef: 0x05,
  alt: 0x06,
  time: 0x07,
  speedRef: 0x0c,
  speed: 0x0d,
  directionRef: 0x10,
  direction: 0x11,
  date: 0x1d,
} as const;

// Bytes per value, by TIFF type: BYTE ASCII SHORT LONG RATIONAL SBYTE UNDEFINED SSHORT SLONG SRATIONAL FLOAT DOUBLE IFD.
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
const MAX_ENTRIES = 1000;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

/** Bytes as display text: UTF-8 when valid, else Latin-1; NULs end it or separate parts, control characters go. */
export function text(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const raw = bytes.subarray(0, end);
  let decoded: string;
  try {
    decoded = utf8.decode(raw);
  } catch {
    decoded = latin1.decode(raw);
  }
  return clean(decoded.replace(/\0+/g, ', '));
}

/**
 * One line of display text: control characters become spaces, runs of space collapse (no-break spaces stay), and
 * bidi overrides and isolates go, so a value can't show its letters in another order than they are stored.
 */
export const clean = (value: string) =>
  value
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[^\S\u00a0]+/g, ' ')
    .trim();

/** Reads IFD0, the Exif and GPS directories and IFD1's preview size from a TIFF block ("II*\0" or "MM\0*"). */
export function readTiff(bytes: Uint8Array): Tiff | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  if (view.getUint16(2, le) !== 42) return null;
  const seen = new Set<number>();

  const decode = (type: number, count: number, at: number): TagValue | undefined => {
    switch (type) {
      case 2:
        return text(bytes.subarray(at, at + count));
      case 1:
      case 6:
      case 7:
        return bytes.subarray(at, at + count);
    }
    // Only the first values matter here (a position is three); a long array is not worth decoding.
    const out: number[] = [];
    const size = SIZES[type] ?? 0;
    for (let i = 0; i < Math.min(count, 64); i++) {
      const p = at + i * size;
      if (type === 3) out.push(view.getUint16(p, le));
      else if (type === 8) out.push(view.getInt16(p, le));
      else if (type === 4 || type === 13) out.push(view.getUint32(p, le));
      else if (type === 9) out.push(view.getInt32(p, le));
      else if (type === 5) out.push(view.getUint32(p, le) / view.getUint32(p + 4, le));
      else if (type === 10) out.push(view.getInt32(p, le) / view.getInt32(p + 4, le));
      else if (type === 11) out.push(view.getFloat32(p, le));
      else if (type === 12) out.push(view.getFloat64(p, le));
    }
    return out;
  };

  /** One directory's tags, and the offset of the next directory (0 for none). */
  const readIfd = (offset: number): { tags: Ifd; next: number } => {
    const tags: Ifd = new Map();
    if (!offset || seen.has(offset) || offset + 2 > bytes.length) return { tags, next: 0 };
    seen.add(offset);
    const count = Math.min(view.getUint16(offset, le), MAX_ENTRIES);
    let entry = offset + 2;
    for (let i = 0; i < count && entry + 12 <= bytes.length; i++, entry += 12) {
      const tag = view.getUint16(entry, le);
      const type = view.getUint16(entry + 2, le);
      const n = view.getUint32(entry + 4, le);
      const size = (SIZES[type] ?? 0) * n;
      if (!size) continue;
      const at = size <= 4 ? entry + 8 : view.getUint32(entry + 8, le);
      if (at + size > bytes.length) continue;
      const value = decode(type, n, at);
      if (value !== undefined && !tags.has(tag)) tags.set(tag, value);
    }
    const next = entry + 4 <= bytes.length ? view.getUint32(entry, le) : 0;
    return { tags, next };
  };

  const pointer = (ifd: Ifd, tag: number) => {
    const value = ifd.get(tag);
    return Array.isArray(value) ? (value[0] ?? 0) : 0;
  };

  const first = readIfd(view.getUint32(4, le));
  const ifd0 = first.tags;
  const ifd1 = readIfd(first.next).tags;
  const start = pointer(ifd1, TAG.thumbOffset);
  const length = pointer(ifd1, TAG.thumbLength);
  return {
    ifd0,
    exif: readIfd(pointer(ifd0, TAG.exifIfd)).tags,
    gps: readIfd(pointer(ifd0, TAG.gpsIfd)).tags,
    thumbnail: start && length && start + length <= bytes.length ? length : 0,
  };
}

/** Finds the TIFF header in an Exif block, with or without the "Exif\0\0" prefix JPEG uses. */
export function tiffIn(block: Uint8Array): Uint8Array | null {
  for (let at = 0; at + 4 <= Math.min(block.length, 64); at++) {
    const [a, b, c, d] = block.subarray(at, at + 4);
    if (
      (a === 0x49 && b === 0x49 && c === 42 && d === 0) ||
      (a === 0x4d && b === 0x4d && c === 0 && d === 42)
    )
      return block.subarray(at);
  }
  return null;
}

export interface Place {
  lat: number;
  lon: number;
  /** Metres above sea level; negative below it. */
  altitude?: number;
  /** Degrees from north the camera faced. */
  direction?: number;
  /** The satellite time, ISO 8601 in UTC: "2026-12-01T09:41:07Z". */
  time?: string;
  /** Kilometres per hour. */
  speed?: number;
}

const ref = (ifd: Ifd, tag: number) => {
  const value = ifd.get(tag);
  return typeof value === 'string' ? value.toUpperCase() : '';
};
const num = (ifd: Ifd, tag: number) => {
  const value = ifd.get(tag);
  return Array.isArray(value) && Number.isFinite(value[0]) ? (value[0] as number) : undefined;
};
// Some cameras write 0/0 for the seconds; that part counts as 0, but the degrees must be a number.
const part = (value: number | undefined) => (value !== undefined && Number.isFinite(value) ? value : 0);
const degrees = (value: TagValue | undefined) =>
  Array.isArray(value) && Number.isFinite(value[0])
    ? part(value[0]) + part(value[1]) / 60 + part(value[2]) / 3600
    : NaN;
const SPEED_KMH: Record<string, number> = { K: 1, M: 1.609344, N: 1.852 };
const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');

/** The position in a GPS directory. Missing, out of range or exactly 0,0 (a camera with no fix) is no position. */
export function placeOf(gps: Ifd): Place | null {
  const lat = degrees(gps.get(GPS_TAG.lat)) * (ref(gps, GPS_TAG.latRef).startsWith('S') ? -1 : 1);
  const lon = degrees(gps.get(GPS_TAG.lon)) * (ref(gps, GPS_TAG.lonRef).startsWith('W') ? -1 : 1);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null;
  if (lat === 0 && lon === 0) return null;
  const place: Place = { lat, lon };
  const altitude = num(gps, GPS_TAG.alt);
  if (altitude !== undefined) {
    const below = gps.get(GPS_TAG.altRef);
    place.altitude = below instanceof Uint8Array && below[0] === 1 ? -altitude : altitude;
  }
  const direction = num(gps, GPS_TAG.direction);
  if (direction !== undefined) place.direction = direction;
  const speed = num(gps, GPS_TAG.speed);
  if (speed !== undefined) place.speed = speed * (SPEED_KMH[ref(gps, GPS_TAG.speedRef) || 'K'] ?? 1);
  const date = gps.get(GPS_TAG.date);
  const time = gps.get(GPS_TAG.time);
  if (typeof date === 'string' && /^\d{4}:\d\d:\d\d/.test(date) && Array.isArray(time) && time.length === 3) {
    const [h = 0, m = 0, s = 0] = time;
    place.time = `${date.slice(0, 10).replaceAll(':', '-')}T${pad(h)}:${pad(m)}:${pad(s)}Z`;
  }
  return place;
}

/** A big-endian TIFF with one directory holding the given SHORT tags, or none. */
function tinyTiff(tags: ReadonlyArray<[number, number]>): Uint8Array {
  const out = new Uint8Array(8 + 2 + tags.length * 12 + 4);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  view.setUint16(8, tags.length);
  tags.forEach(([tag, value], i) => {
    const at = 10 + i * 12;
    view.setUint16(at, tag);
    view.setUint16(at + 2, 3);
    view.setUint32(at + 4, 1);
    view.setUint16(at + 8, value);
  });
  return out;
}

/** The only Exif a clean copy keeps: which way up the photo goes. */
export const orientationTiff = (orientation: number) => tinyTiff([[TAG.orientation, orientation]]);

/** A valid TIFF with nothing in it, for overwriting an Exif block in place. */
export const emptyTiff = () => tinyTiff([]);

const POINTERS: ReadonlySet<number> = new Set([TAG.orientation, TAG.exifIfd, TAG.gpsIfd, 0xa005]);

/**
 * An Exif block that says nothing beyond which way up the photo goes, like the one a clean copy keeps. A block
 * that can't be read at all (null) is not empty: it is still removed, and reported.
 */
export const emptyExif = (tiff: Tiff | null) =>
  tiff !== null &&
  !tiff.exif.size &&
  !tiff.gps.size &&
  !tiff.thumbnail &&
  [...tiff.ifd0.keys()].every((tag) => POINTERS.has(tag));

/**
 * A second Exif block in the same file adds what the first one lacks: its tags, its place when the first has none,
 * its preview. The first block's values win, and orientation only ever comes from the first block.
 */
export function mergeTiff(first: Tiff | null, later: Tiff | null): Tiff | null {
  if (!first || !later) return first ?? later;
  for (const part of ['ifd0', 'exif'] as const)
    for (const [tag, value] of later[part])
      if (tag !== TAG.orientation && !first[part].has(tag)) first[part].set(tag, value);
  if (!placeOf(first.gps)) first.gps = later.gps;
  first.thumbnail ||= later.thumbnail;
  return first;
}

/** The orientation a TIFF block asks for, when it asks for one other than upright (1). */
export function orientationOf(tiff: Tiff | null): number | null {
  const value = tiff?.ifd0.get(TAG.orientation);
  const n = Array.isArray(value) ? value[0] : undefined;
  return n && n >= 2 && n <= 8 ? n : null;
}
