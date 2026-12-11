// A ZIP writer for "Download all": stored entries (photos don't compress), CRC-32 computed beforehand, UTF-8
// names. The archive is a Blob made of its headers and the photos' own Blobs, so nothing is copied to build it.
// Known limit: no ZIP64, so at most 65,535 photos and 4 GB in one archive; past that the page says to save them one by one.

export interface ZipEntry {
  name: string;
  data: Blob;
  crc: number;
}

const LIMIT = 0xffffffff;

/** Names made unique the way a file manager would: "a.jpg", "a (2).jpg". */
export function uniqueNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let unique = name;
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${base} (${n})${ext}`;
    taken.add(unique.toLowerCase());
    return unique;
  });
}

/** MS-DOS time and date, as ZIP stores them, in local time. */
function dosTime(date: Date): [time: number, day: number] {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return [
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  ];
}

export function zipStored(entries: readonly ZipEntry[], now = new Date()): Blob {
  if (entries.length > 0xffff) throw new RangeError('Too many files for one ZIP.');
  const [time, day] = dosTime(now);
  const encoder = new TextEncoder();
  const names = uniqueNames(entries.map((entry) => entry.name)).map((name) => encoder.encode(name));
  const parts: BlobPart[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  entries.forEach((entry, i) => {
    const name = names[i] ?? new Uint8Array();
    const size = entry.data.size;
    if (size >= LIMIT || offset >= LIMIT) throw new RangeError('Too big for one ZIP.');
    // version needed 2.0, flag 11 (UTF-8 names), method 0 (stored)
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true);
    l.setUint16(10, time, true);
    l.setUint16(12, day, true);
    l.setUint32(14, entry.crc, true);
    l.setUint32(18, size, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true);
    c.setUint16(14, day, true);
    c.setUint32(16, entry.crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.set(name, 46);

    parts.push(local, entry.data);
    directory.push(central);
    offset += local.length + size;
  });

  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  if (offset + directorySize >= LIMIT) throw new RangeError('Too big for one ZIP.');
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
