// PNG: drops eXIf, the text chunks (tEXt, zTXt, iTXt: where editors and image generators write captions, XMP,
// prompts and settings), tIME and C2PA's caBX, and keeps every other chunk byte for byte. A rotated photo keeps
// an eXIf holding only its orientation.
import { concat, PhotoError, Removals, type Stripped, startsWith } from './blocks';
import { crc32 } from './crc32';
import { emptyExif, mergeTiff, orientationOf, orientationTiff, readTiff, tiffIn } from './exif';
import { emptyMeta } from './fields';
import { readXmp } from './xmp';

export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const READ_LIMIT = 1 << 20;

/** zlib data, inflated with the browser's own DecompressionStream; stops at `limit` bytes. Null when broken. */
export async function inflate(data: Uint8Array, limit = READ_LIMIT): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream();
    const reader = stream.pipeThrough(new DecompressionStream('deflate')).getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.length;
    }
    if (total >= limit) await reader.cancel();
    return concat(parts).subarray(0, limit);
  } catch {
    return null;
  }
}

/** ImageMagick keeps Exif and XMP as "Raw profile type …" text: a name, a length, then hex. */
function rawProfile(value: string): Uint8Array | null {
  const hex = value.trim().split('\n').slice(2).join('').replace(/\s+/g, '');
  if (!hex || /[^0-9a-f]/i.test(hex) || hex.length % 2) return null;
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

const nul = (bytes: Uint8Array, from: number) => {
  const at = bytes.indexOf(0, from);
  return at < 0 ? bytes.length : at;
};
const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder();

/** A text chunk's keyword and text, inflated when compressed. */
async function readText(type: string, data: Uint8Array): Promise<{ key: string; value: string } | null> {
  const end = nul(data, 0);
  const key = latin1.decode(data.subarray(0, end));
  if (type === 'tEXt') return { key, value: latin1.decode(data.subarray(end + 1)) };
  if (type === 'zTXt') {
    const inflated = await inflate(data.subarray(end + 2));
    return inflated && { key, value: latin1.decode(inflated) };
  }
  // iTXt: keyword, compressed flag, method, language tag, translated keyword, text (UTF-8).
  const compressed = data[end + 1] === 1;
  const language = nul(data, end + 3);
  const translated = nul(data, language + 1);
  const body = data.subarray(translated + 1);
  const raw = compressed ? await inflate(body) : body;
  return raw && { key, value: utf8.decode(raw) };
}

const DROP = new Set(['eXIf', 'exIf', 'zxIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX']);

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export async function stripPng(bytes: Uint8Array): Promise<Stripped> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const meta = emptyMeta();
  const removals = new Removals();
  const keep: Uint8Array[] = [bytes.subarray(0, 8)];
  const xmp: string[] = [];
  let exifAt = -1;
  let pos = 8;
  let ended = false;

  while (pos + 12 <= bytes.length && !ended) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const end = pos + 12 + length;
    if (end > bytes.length) throw new PhotoError('This PNG is cut off.');
    const data = bytes.subarray(pos + 8, pos + 8 + length);
    ended = type === 'IEND';

    if (!DROP.has(type)) keep.push(bytes.subarray(pos, end));
    else if (type === 'tIME') {
      removals.add('time', end - pos);
      const [y1 = 0, y2 = 0, month, day, hour, minute, second] = data;
      const two = (n = 0) => String(n).padStart(2, '0');
      if (length === 7)
        meta.changed = `${(y1 << 8) | y2}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}Z`;
    } else if (type === 'caBX') removals.add('credentials', end - pos);
    else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const entry = await readText(type, data);
      const key = entry?.key.toLowerCase() ?? '';
      if (key === 'xml:com.adobe.xmp') {
        removals.add('xmp', end - pos);
        if (entry) xmp.push(entry.value);
      } else if (key.startsWith('raw profile type ')) {
        const profile = entry && rawProfile(entry.value);
        const name = key.slice('raw profile type '.length);
        if (profile && (name === 'exif' || name === 'app1') && !meta.tiff) {
          removals.add('exif', end - pos);
          meta.tiff = readTiff(tiffIn(profile) ?? new Uint8Array());
        } else if (profile && name === 'xmp') {
          removals.add('xmp', end - pos);
          xmp.push(utf8.decode(profile));
        } else removals.add(name === 'iptc' || name === '8bim' ? 'iptc' : 'text', end - pos);
      } else {
        removals.add('text', end - pos);
        if (entry?.key && entry.value.trim()) meta.texts.push(entry);
      }
    } else {
      const tiff = readTiff(tiffIn(data) ?? new Uint8Array());
      if (!emptyExif(tiff)) removals.add('exif', end - pos);
      if (exifAt < 0) {
        exifAt = keep.length;
        meta.tiff = tiff;
      } else meta.tiff = mergeTiff(meta.tiff, tiff);
    }
    pos = end;
  }
  if (!ended) throw new PhotoError('This PNG is cut off.');
  if (pos < bytes.length) removals.add('after', bytes.length - pos);
  if (xmp.length) meta.xmp = readXmp(xmp.join('\n'));

  const kept: string[] = keep.some((part) => startsWith(part, 4, 'iCCP')) ? ['Color profile'] : [];
  const orientation = orientationOf(meta.tiff);
  if (orientation && exifAt >= 0) {
    keep.splice(exifAt, 0, chunk('eXIf', orientationTiff(orientation)));
    kept.push('Orientation');
  }
  return { meta, removed: removals.list, kept, clean: concat(keep), problem: null };
}
