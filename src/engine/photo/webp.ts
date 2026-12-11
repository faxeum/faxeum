// WebP: drops the EXIF and XMP chunks, clears their flags in VP8X and fixes the RIFF size. Every other chunk
// stays byte for byte, except C2PA (Content Credentials), which is dropped too. A rotated photo keeps an EXIF
// chunk holding only its orientation.
import { concat, PhotoError, Removals, type Stripped, startsWith } from './blocks';
import { emptyExif, mergeTiff, orientationOf, orientationTiff, readTiff, tiffIn } from './exif';
import { emptyMeta } from './fields';
import { readXmp } from './xmp';

const FLAG_ICC = 0x20;
const FLAG_EXIF = 0x08;
const FLAG_XMP = 0x04;

function chunk(fourcc: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length % 2));
  out.set(new TextEncoder().encode(fourcc));
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

export function stripWebp(bytes: Uint8Array): Stripped {
  if (!startsWith(bytes, 0, 'RIFF') || !startsWith(bytes, 8, 'WEBP'))
    throw new PhotoError('This WebP is damaged.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = Math.min(bytes.length, 8 + view.getUint32(4, true));
  const meta = emptyMeta();
  const removals = new Removals();
  const keep: Uint8Array[] = [bytes.subarray(0, 12)];
  // The extended format's VP8X chunk comes first; its flags byte sits at offset 20.
  const extended = startsWith(bytes, 12, 'VP8X');
  let exifAt = -1;
  let pos = 12;

  while (pos + 8 <= riffEnd) {
    const fourcc = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    const size = view.getUint32(pos + 4, true);
    const end = Math.min(riffEnd, pos + 8 + size + (size % 2));
    if (pos + 8 + size > riffEnd) throw new PhotoError('This WebP is cut off.');
    const data = bytes.subarray(pos + 8, pos + 8 + size);
    if (fourcc === 'EXIF') {
      const tiff = readTiff(tiffIn(data) ?? new Uint8Array());
      if (!emptyExif(tiff)) removals.add('exif', end - pos);
      if (exifAt < 0) {
        exifAt = keep.length;
        meta.tiff = tiff;
      } else meta.tiff = mergeTiff(meta.tiff, tiff);
    } else if (fourcc === 'XMP ') {
      removals.add('xmp', end - pos);
      meta.xmp = readXmp(new TextDecoder().decode(data));
    } else if (fourcc === 'C2PA') removals.add('credentials', end - pos);
    else keep.push(bytes.subarray(pos, end));
    pos = end;
  }
  if (pos < bytes.length) removals.add('after', bytes.length - pos);

  const orientation = extended && exifAt >= 0 ? orientationOf(meta.tiff) : null;
  if (orientation) keep.splice(exifAt, 0, chunk('EXIF', orientationTiff(orientation)));
  const clean = concat(keep);
  new DataView(clean.buffer).setUint32(4, clean.length - 8, true);
  if (extended) clean[20] &= ~(FLAG_XMP | (orientation ? 0 : FLAG_EXIF));
  const kept: string[] = extended && clean[20] & FLAG_ICC ? ['Color profile'] : [];
  if (orientation) kept.push('Orientation');
  return { meta, removed: removals.list, kept, clean, problem: null };
}
