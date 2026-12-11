// The photo cleaner's engine: what a photo gives away, and a clean copy without it, pixels untouched.
//   sniff(head)          the format, from the first bytes (never the file name)
//   inspectPhoto(bytes)  { report, clean }: the fields to show, and the clean copy, or null with a reason
// Each format lives in its own file (jpeg, png, webp, heif). Every clean copy is read again before it is handed
// back, and searched for any Exif or XMP position left anywhere in it: if one is found, there is no copy.
import { find, PhotoError, type Removed, type Stripped } from './blocks';
import { type Place, placeOf, readTiff } from './exif';
import { bytesLabel, type Described, fieldsOf, type Headline, type PhotoField } from './fields';
import { stripHeif } from './heif';
import { stripJpeg } from './jpeg';
import { PNG_SIGNATURE, stripPng } from './png';
import { stripWebp } from './webp';

export type PhotoFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'avif';

export const FORMATS: Record<PhotoFormat, { name: string; mime: string; ext: string }> = {
  jpeg: { name: 'JPEG', mime: 'image/jpeg', ext: 'jpg' },
  png: { name: 'PNG', mime: 'image/png', ext: 'png' },
  webp: { name: 'WebP', mime: 'image/webp', ext: 'webp' },
  heic: { name: 'HEIC', mime: 'image/heic', ext: 'heic' },
  avif: { name: 'AVIF', mime: 'image/avif', ext: 'avif' },
};

export const SUPPORTED = 'JPEG, PNG, WebP, HEIC and AVIF';

/** Bytes the format check needs from the start of a file. */
export const HEAD_BYTES = 64;

const HEIF_BRANDS =
  /^(heic|heix|heim|heis|hevc|hevx|hevm|hevs|mif1|msf1|mif2|miaf|MiHE|MiHA|MiHB|avif|avis|avio)$/;
const VIDEO_BRANDS = /^(qt {2}|isom|iso\d|mp4[12]|M4V |M4A |3gp\d|3g2\w|avc1|dash|crx )$/;

export type Sniffed = PhotoFormat | 'gif' | 'tiff' | 'bmp' | 'jxl' | 'video' | 'unknown';

/** The format, by its bytes. HEIF files say what they hold in their ftyp brands. */
export function sniff(head: Uint8Array): Sniffed {
  const at = (offset: number, ...values: number[]) => values.every((value, i) => head[offset + i] === value);
  const text = (offset: number, length: number) =>
    String.fromCharCode(...head.subarray(offset, offset + length));
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, ...PNG_SIGNATURE)) return 'png';
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') return 'webp';
  if (text(4, 4) === 'ftyp') {
    const size = Math.min(
      head.length,
      new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0),
    );
    const brands = [text(8, 4)];
    for (let offset = 16; offset + 4 <= size; offset += 4) brands.push(text(offset, 4));
    if (brands.some((brand) => HEIF_BRANDS.test(brand)))
      return brands.some((brand) => brand === 'avif' || brand === 'avis') ? 'avif' : 'heic';
    return brands.some((brand) => VIDEO_BRANDS.test(brand)) ? 'video' : 'unknown';
  }
  if (text(0, 4) === 'GIF8') return 'gif';
  if (at(0, 0x49, 0x49, 42, 0) || at(0, 0x4d, 0x4d, 0, 42)) return 'tiff';
  if (text(0, 2) === 'BM') return 'bmp';
  if (at(0, 0xff, 0x0a) || at(4, 0x4a, 0x58, 0x4c, 0x20)) return 'jxl';
  return 'unknown';
}

const OTHER: Partial<Record<Sniffed, string>> = {
  gif: 'GIF files',
  tiff: 'TIFF and camera raw files',
  bmp: 'BMP files',
  jxl: 'JPEG XL files',
};

/** Why a file that isn't a supported photo can't be read, in plain words. */
export function unsupported(kind: Sniffed): string {
  if (kind === 'video') return `This looks like a video. Faxeum reads photos: ${SUPPORTED}.`;
  const name = OTHER[kind];
  return name
    ? `${name} aren't supported yet. Faxeum reads ${SUPPORTED}.`
    : `This isn't a photo Faxeum can read. It reads ${SUPPORTED}.`;
}

export interface PhotoReport {
  format: PhotoFormat;
  fields: PhotoField[];
  /** Rounded to 4 decimals (about 11 m): all the page shows, and all it needs for the map. */
  place: Place | null;
  headline: Headline;
  removed: Removed[];
  kept: string[];
  /** Set when there is no clean copy, with the reason. */
  problem: string | null;
}

export interface Inspected {
  report: PhotoReport;
  clean: Uint8Array | null;
}

export const NOT_CLEANED =
  "Faxeum couldn't prove the copy is clean, so it doesn't hand one back. Export the photo as a JPEG and drop that.";

function strip(format: PhotoFormat, bytes: Uint8Array): Stripped | Promise<Stripped> {
  if (format === 'jpeg') return stripJpeg(bytes);
  if (format === 'png') return stripPng(bytes);
  if (format === 'webp') return stripWebp(bytes);
  return stripHeif(bytes);
}

/** Any Exif block with a position, anywhere in the bytes, or any XMP position property. */
export function strayPlace(bytes: Uint8Array): boolean {
  if (find(bytes, 'GPSLatitude') >= 0 || find(bytes, 'GPSLongitude') >= 0) return true;
  for (const [first, header] of [
    [0x49, [0x49, 0x49, 42, 0]],
    [0x4d, [0x4d, 0x4d, 0, 42]],
  ] as const)
    for (
      let at = bytes.indexOf(first);
      at >= 0 && at + 8 <= bytes.length;
      at = bytes.indexOf(first, at + 1)
    ) {
      if (!header.every((value, i) => bytes[at + i] === value)) continue;
      const tiff = readTiff(bytes.subarray(at));
      if (tiff && placeOf(tiff.gps)) return true;
    }
  return false;
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;

export async function inspectPhoto(bytes: Uint8Array): Promise<Inspected> {
  const kind = sniff(bytes.subarray(0, HEAD_BYTES));
  if (!(kind in FORMATS)) throw new PhotoError(unsupported(kind));
  const format = kind as PhotoFormat;
  const stripped = await strip(format, bytes);
  const { fields, place, headline } = await fieldsOf(stripped.meta);

  let clean = stripped.clean;
  let problem = stripped.problem;
  if (clean) {
    let left: Described | null = null;
    try {
      left = await fieldsOf((await strip(format, clean)).meta);
    } catch {
      // A copy that can't be read back can't be shown to be clean; what the photo holds is still shown.
    }
    if (!left || left.fields.length || left.place || strayPlace(clean)) {
      clean = null;
      problem = NOT_CLEANED;
    }
  }

  const removed = stripped.removed;
  // A block with no size is one the cleaner found but couldn't reach (a refused HEIF item).
  const sized = removed.filter((block) => block.bytes > 0);
  // A copy refused over data Faxeum can't read must not sit under "Nothing hidden found."
  const shown: Headline =
    headline.kind === 'none' && problem === NOT_CLEANED
      ? {
          kind: 'extra',
          title: "Holds data Faxeum can't read.",
          detail: 'It may say where the photo was taken.',
        }
      : headline.kind === 'none' && removed.length
        ? {
            kind: 'extra' as const,
            title: 'Holds extra data.',
            detail: sized.length
              ? sized.map((block) => `${block.what}, ${bytesLabel(block.bytes)}`).join('; ')
              : `${removed.map((block) => block.what).join(' and ')}, stored in a way Faxeum can't read yet.`,
          }
        : headline;
  return {
    report: {
      format,
      fields,
      place: place && { ...place, lat: round(place.lat), lon: round(place.lon) },
      headline: shown,
      removed,
      kept: stripped.kept,
      problem,
    },
    clean,
  };
}

// The extensions each format goes by; any other one is replaced by the format's own.
const EXTENSIONS: Record<PhotoFormat, RegExp> = {
  jpeg: /^(jpe?g|jpe|jfif)$/i,
  png: /^png$/i,
  webp: /^webp$/i,
  heic: /^(heic|heif|hif)$/i,
  avif: /^avif$/i,
};

/** "IMG_2041.HEIC" -> "IMG_2041-clean.HEIC"; HEIC bytes named "a.jpg" -> "a-clean.heic", by their format. */
export function cleanName(name: string, format: PhotoFormat): string {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name || 'photo';
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  return `${base}-clean.${EXTENSIONS[format].test(ext) ? ext : FORMATS[format].ext}`;
}
