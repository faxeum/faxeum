// JPEG: walks the segments, keeps JFIF (APP0), the color profile (APP2 ICC), Adobe's color info (APP14) and every
// image segment byte for byte, and drops the rest: Exif, XMP, IPTC, comments and other maker data. A preview inside
// JFIF goes, and whatever sits after the end of the image (extra images, a motion photo's video) goes too. A rotated
// photo gets a 26-byte Exif holding only its orientation, so it still shows upright.
import { type BlockKind, concat, PhotoError, Removals, type Stripped, startsWith } from './blocks';
import { emptyExif, mergeTiff, orientationOf, orientationTiff, readTiff, text, tiffIn } from './exif';
import { emptyMeta } from './fields';
import { readXmp } from './xmp';

const EXIF_ID = 'Exif\0\0';
const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
const PHOTOSHOP_ID = 'Photoshop 3.0\0';

const SOS = 0xda;
const EOI = 0xd9;
const COM = 0xfe;

/** What a segment is: kept, or the kind of block it is when removed. */
function classify(marker: number, body: Uint8Array): 'keep' | BlockKind {
  if (marker < 0xe0 || (marker > 0xef && marker !== COM)) return 'keep';
  if (marker === COM) return 'comment';
  if (marker === 0xe0) return startsWith(body, 0, 'JFIF\0') ? 'keep' : 'thumbnail';
  if (marker === 0xe1) {
    if (startsWith(body, 0, 'Exif')) return 'exif';
    return startsWith(body, 0, 'http://ns.adobe.com/') ? 'xmp' : 'maker';
  }
  if (marker === 0xe2) {
    if (startsWith(body, 0, 'ICC_PROFILE\0')) return 'keep';
    return startsWith(body, 0, 'MPF\0') ? 'images' : 'maker';
  }
  if (marker === 0xeb) return 'credentials';
  if (marker === 0xed) return startsWith(body, 0, PHOTOSHOP_ID) ? 'iptc' : 'maker';
  if (marker === 0xee) return 'keep';
  return 'maker';
}

/** IPTC IIM record 2 out of a Photoshop APP13 block's 8BIM resources. */
export function readIptc(body: Uint8Array): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let p = PHOTOSHOP_ID.length;
  while (p + 12 <= body.length && startsWith(body, p, '8BIM')) {
    const id = view.getUint16(p + 4);
    const nameLength = body[p + 6] ?? 0;
    // A Pascal-string name, padded so length byte + name is even.
    let q = p + 7 + nameLength;
    if ((nameLength + 1) % 2) q++;
    if (q + 4 > body.length) break;
    const size = view.getUint32(q);
    const data = body.subarray(q + 4, Math.min(body.length, q + 4 + size));
    if (id === 0x0404) {
      const iim = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let r = 0; r + 5 <= data.length && data[r] === 0x1c; ) {
        const length = iim.getUint16(r + 3);
        // An extended length (top bit set) only appears for huge values; stop there.
        if (length & 0x8000) break;
        const dataset = data[r + 2] ?? 0;
        const value = text(data.subarray(r + 5, r + 5 + length));
        if (data[r + 1] === 2 && value) out.set(dataset, [...(out.get(dataset) ?? []), value]);
        r += 5 + length;
      }
    }
    p = q + 4 + size + (size % 2);
  }
  return out;
}

function afterKind(trailing: Uint8Array): BlockKind {
  for (
    let at = trailing.indexOf(0xff);
    at >= 0 && at + 2 < trailing.length;
    at = trailing.indexOf(0xff, at + 1)
  )
    if (trailing[at + 1] === 0xd8 && trailing[at + 2] === 0xff) return 'images';
  for (let at = trailing.indexOf(0x66); at >= 0; at = trailing.indexOf(0x66, at + 1))
    if (startsWith(trailing, at, 'ftyp')) return 'video';
  return 'after';
}

export function stripJpeg(bytes: Uint8Array): Stripped {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PhotoError('This JPEG is damaged.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const meta = emptyMeta();
  const removals = new Removals();
  const xmp: string[] = [];
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let exifAt = -1;
  let icc = false;
  let pos = 2;

  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) throw new PhotoError('This JPEG is damaged.');
    // Any number of 0xFF fill bytes may come before a marker.
    let m = pos + 1;
    while (bytes[m] === 0xff) m++;
    const marker = bytes[m];
    if (marker === undefined) break;
    if (marker === EOI) {
      keep.push(bytes.subarray(pos, m + 1));
      pos = m + 1;
      break;
    }
    // Markers without a length: restart markers, a stray SOI, TEM.
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      keep.push(bytes.subarray(pos, m + 1));
      pos = m + 1;
      continue;
    }
    if (m + 3 > bytes.length) throw new PhotoError('This JPEG is cut off.');
    const end = m + 1 + view.getUint16(m + 1);
    if (end > bytes.length || end < m + 3) throw new PhotoError('This JPEG is cut off.');
    const body = bytes.subarray(m + 3, end);
    const kind = classify(marker, body);

    if (kind === 'keep' && marker === 0xe0 && body.length > 14) {
      // JFIF's header is 14 bytes; whatever follows is an uncompressed preview. The copy keeps the header only.
      keep.push(Uint8Array.of(0xff, 0xe0, 0, 16, ...body.subarray(0, 12), 0, 0));
      removals.add('thumbnail', body.length - 14);
    } else if (kind === 'keep') {
      keep.push(bytes.subarray(pos, end));
      if (marker === 0xe2) icc = true;
    } else if (kind === 'exif') {
      const tiff = readTiff(tiffIn(body) ?? new Uint8Array());
      // An orientation-only Exif (what a clean copy keeps) is rewritten, not reported.
      if (!emptyExif(tiff)) removals.add(kind, end - pos);
      if (exifAt < 0) {
        exifAt = keep.length;
        meta.tiff = tiff;
      } else meta.tiff = mergeTiff(meta.tiff, tiff);
    } else {
      removals.add(kind, end - pos);
      if (kind === 'xmp' && startsWith(body, 0, XMP_ID))
        xmp.push(new TextDecoder().decode(body.subarray(XMP_ID.length)));
      else if (kind === 'iptc') meta.iptc = readIptc(body);
      else if (kind === 'comment') meta.comments.push(text(body));
    }
    pos = end;

    if (marker === SOS) {
      // Entropy-coded data runs to the next marker: an 0xFF not followed by 0x00 (stuffing) or a restart marker.
      let at = bytes.indexOf(0xff, pos);
      while (at >= 0 && at + 1 < bytes.length) {
        const next = bytes[at + 1] ?? 0;
        if (next !== 0x00 && (next < 0xd0 || next > 0xd7)) break;
        at = bytes.indexOf(0xff, at + 2);
      }
      const stop = at < 0 || at + 1 >= bytes.length ? bytes.length : at;
      keep.push(bytes.subarray(pos, stop));
      pos = stop;
    }
  }

  if (pos < bytes.length) {
    const trailing = bytes.subarray(pos);
    removals.add(afterKind(trailing), trailing.length);
  }
  if (xmp.length) meta.xmp = readXmp(xmp.join('\n'));

  const kept = icc ? ['Color profile'] : [];
  const orientation = orientationOf(meta.tiff);
  if (orientation && exifAt >= 0) {
    const tiff = orientationTiff(orientation);
    const segment = new Uint8Array(4 + EXIF_ID.length + tiff.length);
    segment.set([0xff, 0xe1, 0, 2 + EXIF_ID.length + tiff.length]);
    segment.set(new TextEncoder().encode(EXIF_ID), 4);
    segment.set(tiff, 4 + EXIF_ID.length);
    keep.splice(exifAt, 0, segment);
    kept.push('Orientation');
  }
  return { meta, removed: removals.list, kept, clean: concat(keep), problem: null };
}
