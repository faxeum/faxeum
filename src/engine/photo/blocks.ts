// What every format's cleaner hands back, and the small byte helpers they share.
import type { Meta } from './fields';

/** Kinds of block a cleaner removes, as the page names them. */
export const BLOCKS = {
  exif: 'Exif (camera, time and place)',
  xmp: 'XMP (editing and descriptions)',
  iptc: 'IPTC and Photoshop data',
  comment: 'Comments',
  text: 'Text chunks',
  time: 'Last-changed time',
  thumbnail: 'Thumbnail',
  // Known limit: Content Credentials are removed whole but never read, so a place or a name inside them
  // isn't shown.
  credentials: 'Content Credentials',
  maker: 'Other maker data',
  images: 'Extra images after the photo',
  video: 'Motion photo video',
  after: 'Data after the end of the photo',
} as const;
export type BlockKind = keyof typeof BLOCKS;

export interface Removed {
  kind: BlockKind;
  what: string;
  bytes: number;
}

export interface Stripped {
  meta: Meta;
  removed: Removed[];
  /** What the clean copy keeps on purpose, beyond the image: "Color profile", "Orientation". */
  kept: string[];
  /** Null when the file can't be cleaned safely; `problem` says why. */
  clean: Uint8Array | null;
  problem: string | null;
}

/** Sums removed blocks by kind, in the order first seen. */
export class Removals {
  private byKind = new Map<BlockKind, Removed>();
  add(kind: BlockKind, bytes: number) {
    const found = this.byKind.get(kind);
    if (found) found.bytes += bytes;
    else this.byKind.set(kind, { kind, what: BLOCKS[kind], bytes });
  }
  get list(): Removed[] {
    return [...this.byKind.values()];
  }
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

export const startsWith = (bytes: Uint8Array, at: number, id: string) => ascii(bytes, at, id.length) === id;

/** The first index of an ASCII string in bytes, or -1. */
export function find(bytes: Uint8Array, needle: string, from = 0): number {
  const first = needle.charCodeAt(0);
  for (let at = bytes.indexOf(first, from); at >= 0; at = bytes.indexOf(first, at + 1))
    if (startsWith(bytes, at, needle)) return at;
  return -1;
}

/** Thrown for files that can't be read; the message is ours and safe to show. */
export class PhotoError extends Error {
  override name = 'PhotoError';
}
