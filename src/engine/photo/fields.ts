// Turns what a photo's metadata blocks hold into plain fields, grouped and labelled for people, and picks the
// headline: the one thing that matters most in this photo.
import { findSecrets, redact } from '../keys/scan';
import { clean, type Ifd, type Place, placeOf, TAG, type TagValue, type Tiff, text } from './exif';
import { type Xmp, xmpDegrees } from './xmp';

export type FieldGroup = 'key' | 'place' | 'time' | 'camera' | 'person' | 'software' | 'other';

export interface PhotoField {
  group: FieldGroup;
  label: string;
  value: string;
}

/** Everything read from one photo, before it is described. */
export interface Meta {
  tiff: Tiff | null;
  xmp: Xmp | null;
  /** IPTC IIM record 2, by dataset number. */
  iptc: Map<number, string[]> | null;
  /** PNG text chunks other than the XMP and Exif they can carry. */
  texts: { key: string; value: string }[];
  /** JPEG comment segments. */
  comments: string[];
  /** PNG tIME: when the file was last changed, in UTC. */
  changed: string | null;
}

export const emptyMeta = (): Meta => ({
  tiff: null,
  xmp: null,
  iptc: null,
  texts: [],
  comments: [],
  changed: null,
});

export type HeadlineKind =
  | 'key'
  | 'place'
  | 'names'
  | 'serial'
  | 'person'
  | 'camera'
  | 'time'
  | 'software'
  | 'other'
  | 'extra'
  | 'none';

export interface Headline {
  kind: HeadlineKind;
  title: string;
  detail: string;
}

export interface Described {
  fields: PhotoField[];
  /** The GPS position, at full precision (the page rounds it). */
  place: Place | null;
  headline: Headline;
}

const MAX_VALUE = 160;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WINDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

/** "1.9 KB", with a no-break space so the unit never sits alone on a line. */
export const bytesLabel = (n: number) =>
  n < 1024
    ? `${n}\u00a0B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)}\u00a0KB`
      : `${(n / 1024 / 1024).toFixed(1)}\u00a0MB`;

/** "38.7075° N, 9.1364° W": four decimals, about 11 metres. */
export const coordinates = ({ lat, lon }: { lat: number; lon: number }) =>
  `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'W' : 'E'}`;

/**
 * "1 Dec 2026, 09:41:07 (UTC+01:00)" from Exif ("2026:12:01 09:41:07") or XMP (ISO 8601) dates. No-break spaces
 * keep the date, and the time with its zone, whole: a line breaks only after the comma.
 */
export function when(raw: string, offset?: string): string | null {
  const match = raw.match(
    /^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?/,
  );
  if (!match) return raw.trim() && !/^[\s:0-]*$/.test(raw) ? raw.trim() : null;
  const [, year, month, day, hour, minute, second, zone] = match;
  const name = MONTHS[Number(month) - 1];
  if (!name || year === '0000' || !Number(day)) return null;
  let out = `${Number(day)}\u00a0${name}\u00a0${year}`;
  if (hour) out += `, ${hour}:${minute}${second ? `:${second}` : ''}`;
  const tz = offset?.trim() || zone;
  if (tz)
    out +=
      tz === 'Z' ? '\u00a0(UTC)' : `\u00a0(UTC${tz.length === 5 ? `${tz.slice(0, 3)}:${tz.slice(3)}` : tz})`;
  return out;
}

/** "Apple iPhone 15 Pro", "NIKON D850": the maker is left out when the model already starts with it. */
export function deviceName(make = '', model = ''): string {
  const first = make.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!model) return make;
  if (!first || model.toLowerCase().startsWith(first)) return model;
  return `${make} ${model}`;
}

const str = (ifd: Ifd | undefined, tag: number): string | undefined => {
  const value = ifd?.get(tag);
  return typeof value === 'string' && value ? value : undefined;
};

/** Windows' XP tags: UCS-2 little-endian in a BYTE array. */
function ucs2(value: TagValue | undefined): string | undefined {
  if (!(value instanceof Uint8Array)) return undefined;
  const out = clean(new TextDecoder('utf-16le').decode(value).replace(/\0+$/, ''));
  return out || undefined;
}

/** Exif UserComment: an 8-byte character code, then the text. */
function comment(value: TagValue | undefined): string | undefined {
  if (!(value instanceof Uint8Array) || value.length <= 8) return undefined;
  const code = new TextDecoder('latin1').decode(value.subarray(0, 8)).replace(/\0+$/, '');
  const body = value.subarray(8);
  const out = code === 'UNICODE' ? clean(new TextDecoder('utf-16be').decode(body)) : text(body);
  return out.replace(/\0/g, '').trim() || undefined;
}

/** Field values as the person reads them: shortened, with the length of what was left out. */
const short = (value: string) =>
  value.length <= MAX_VALUE
    ? value
    : `${value.slice(0, MAX_VALUE).trimEnd()}… (${value.length.toLocaleString('en-US')} characters)`;

const PNG_LABELS: Record<string, [FieldGroup, string]> = {
  title: ['person', 'Title'],
  author: ['person', 'Author'],
  description: ['person', 'Description'],
  copyright: ['person', 'Copyright'],
  comment: ['person', 'Comment'],
  disclaimer: ['other', 'Disclaimer'],
  warning: ['other', 'Warning'],
  source: ['camera', 'Made on'],
  software: ['software', 'Software'],
  'creation time': ['time', 'Created'],
  'date:create': ['time', 'Created'],
  'date:modify': ['time', 'Last changed'],
  'date:timestamp': ['time', 'Last changed'],
  parameters: ['software', 'Prompt and settings'],
  prompt: ['software', 'Prompt (ComfyUI)'],
  workflow: ['software', 'Workflow (ComfyUI)'],
};

// IPTC IIM, record 2.
const IPTC_LABELS: Record<number, [FieldGroup, string]> = {
  5: ['person', 'Title'],
  25: ['person', 'Keywords'],
  80: ['person', 'Creator'],
  85: ['person', 'Creator’s job title'],
  92: ['place', 'Place'],
  90: ['place', 'Place'],
  95: ['place', 'Place'],
  101: ['place', 'Place'],
  105: ['person', 'Headline'],
  110: ['person', 'Credit'],
  115: ['person', 'Source'],
  116: ['person', 'Copyright'],
  118: ['person', 'Contact'],
  120: ['person', 'Description'],
  122: ['person', 'Caption writer'],
};

// XMP properties worth naming, in display order. Everything else is counted under "More XMP".
const XMP_LABELS: Array<[string, FieldGroup, string]> = [
  ['Iptc4xmpExt:Sublocation', 'place', 'Place'],
  ['Iptc4xmpCore:Location', 'place', 'Place'],
  ['photoshop:City', 'place', 'Place'],
  ['Iptc4xmpExt:City', 'place', 'Place'],
  ['photoshop:State', 'place', 'Place'],
  ['Iptc4xmpExt:ProvinceState', 'place', 'Place'],
  ['photoshop:Country', 'place', 'Place'],
  ['Iptc4xmpExt:CountryName', 'place', 'Place'],
  ['exif:DateTimeOriginal', 'time', 'Taken'],
  ['photoshop:DateCreated', 'time', 'Taken'],
  ['xmp:CreateDate', 'time', 'Created'],
  ['xmp:ModifyDate', 'time', 'Last changed'],
  ['tiff:Make', 'camera', 'Camera'],
  ['tiff:Model', 'camera', 'Camera'],
  ['aux:Lens', 'camera', 'Lens'],
  ['exifEX:LensModel', 'camera', 'Lens'],
  ['aux:SerialNumber', 'camera', 'Serial number'],
  ['exifEX:BodySerialNumber', 'camera', 'Serial number'],
  ['aux:LensSerialNumber', 'camera', 'Lens serial number'],
  ['exifEX:LensSerialNumber', 'camera', 'Lens serial number'],
  ['exif:ImageUniqueID', 'camera', 'Photo ID'],
  ['aux:OwnerName', 'person', 'Owner'],
  ['exifEX:CameraOwnerName', 'person', 'Owner'],
  ['dc:creator', 'person', 'Creator'],
  ['photoshop:AuthorsPosition', 'person', 'Creator’s job title'],
  ['mwg-rs:Name', 'person', 'People tagged'],
  ['MPReg:PersonDisplayName', 'person', 'People tagged'],
  ['Iptc4xmpCore:CiEmailWork', 'person', 'Contact'],
  ['Iptc4xmpCore:CiTelWork', 'person', 'Contact'],
  ['Iptc4xmpCore:CiUrlWork', 'person', 'Contact'],
  ['Iptc4xmpCore:CiAdrExtadr', 'person', 'Contact'],
  ['Iptc4xmpCore:CiAdrCity', 'person', 'Contact'],
  ['Iptc4xmpCore:CiAdrCtry', 'person', 'Contact'],
  ['dc:rights', 'person', 'Copyright'],
  ['dc:title', 'person', 'Title'],
  ['dc:description', 'person', 'Description'],
  ['dc:subject', 'person', 'Keywords'],
  ['xmp:CreatorTool', 'software', 'Made with'],
  ['xmpMM:OriginalDocumentID', 'software', 'Document ID'],
  ['xmpMM:DocumentID', 'software', 'Document ID'],
];
// Shown through other fields (the camera pair, positions), or bookkeeping that says nothing about the person.
const XMP_QUIET =
  /^(exif:GPS|xmpMM:(History|InstanceID|DerivedFrom)|xmpNote:|xmp:MetadataDate|tiff:Orientation)/;

/** Fields by group and label; a second value for the same label joins the first, once. */
class Fields {
  list: PhotoField[] = [];
  // Each field's values, and each time also without its zone: XMP often repeats an Exif time without one, and
  // that is the same time, not a second one. A set finds a repeat at once, even among thousands of comments.
  private held = new Map<string, Set<string>>();
  add(group: FieldGroup, label: string, value: string | null | undefined) {
    const one = value && clean(value);
    if (!one) return;
    const key = `${group}\n${label}`;
    const held = this.held.get(key) ?? new Set<string>();
    if (held.has(one)) return;
    const same = this.list.find((field) => field.label === label && field.group === group);
    if (same) same.value = `${same.value} · ${one}`;
    else this.list.push({ group, label, value: one });
    this.held.set(key, held.add(one).add(one.replace(/\u00a0\(UTC[^)]*\)$/, '')));
  }
  has = (label: string) => this.list.some((field) => field.label === label);
}

function xmpPlace(xmp: Xmp | null): Place | null {
  const get = (key: string) => xmp?.props.get(key)?.[0];
  const lat = xmpDegrees(get('exif:GPSLatitude'));
  const lon = xmpDegrees(get('exif:GPSLongitude'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

const ORDER: FieldGroup[] = ['key', 'place', 'time', 'camera', 'person', 'software', 'other'];

/** The fields a photo carries, in display order, every value masked if it holds a key. */
export async function fieldsOf(meta: Meta): Promise<Described> {
  const fields = new Fields();
  const { tiff, xmp } = meta;
  const ifd0 = tiff?.ifd0;
  const exif = tiff?.exif;
  const place = (tiff && placeOf(tiff.gps)) ?? xmpPlace(xmp);

  if (place) {
    fields.add('place', 'Coordinates', coordinates(place));
    if (place.altitude !== undefined)
      fields.add(
        'place',
        'Altitude',
        `${Math.round(Math.abs(place.altitude))} m ${place.altitude < 0 ? 'below' : 'above'} sea level`,
      );
    if (place.direction !== undefined)
      fields.add(
        'place',
        'Facing',
        `${Math.round(place.direction) % 360}° (${WINDS[Math.round(place.direction / 45) % 8]})`,
      );
    if (place.speed !== undefined) fields.add('place', 'Moving at', `${Math.round(place.speed)} km/h`);
    if (place.time) fields.add('place', 'Satellite time', when(place.time));
  }

  const taken = str(exif, TAG.dateTimeOriginal);
  fields.add(
    'time',
    'Taken',
    taken && when(taken, str(exif, TAG.offsetTimeOriginal) ?? str(exif, TAG.offsetTime)),
  );
  const digitized = str(exif, TAG.dateTimeDigitized);
  if (digitized !== taken)
    fields.add('time', 'Digitized', digitized && when(digitized, str(exif, TAG.offsetTimeDigitized)));
  const changed = str(ifd0, TAG.dateTime);
  if (changed !== taken)
    fields.add('time', 'Last changed', changed && when(changed, str(exif, TAG.offsetTime)));
  fields.add('time', 'Last changed', meta.changed && when(meta.changed));

  fields.add('camera', 'Camera', deviceName(str(ifd0, TAG.make), str(ifd0, TAG.model)));
  fields.add('camera', 'Lens', deviceName(str(exif, TAG.lensMake), str(exif, TAG.lensModel)));
  fields.add('camera', 'Serial number', str(exif, TAG.bodySerial));
  fields.add('camera', 'Lens serial number', str(exif, TAG.lensSerial));
  fields.add('camera', 'Photo ID', str(exif, TAG.imageUniqueId));
  const maker = exif?.get(TAG.makerNote);
  if (maker instanceof Uint8Array && maker.length)
    fields.add(
      'camera',
      'Maker notes',
      `${bytesLabel(maker.length)} of the maker's own data, which can hold the serial number`,
    );

  fields.add('person', 'Owner', str(exif, TAG.ownerName));
  fields.add('person', 'Artist', str(ifd0, TAG.artist));
  fields.add('person', 'Author', ucs2(ifd0?.get(TAG.xpAuthor)));
  fields.add('person', 'Copyright', str(ifd0, TAG.copyright));
  fields.add('person', 'Title', ucs2(ifd0?.get(TAG.xpTitle)));
  fields.add('person', 'Subject', ucs2(ifd0?.get(TAG.xpSubject)));
  fields.add('person', 'Description', str(ifd0, TAG.description));
  fields.add('person', 'Comment', comment(exif?.get(TAG.userComment)));
  fields.add('person', 'Comment', ucs2(ifd0?.get(TAG.xpComment)));
  fields.add('person', 'Keywords', ucs2(ifd0?.get(TAG.xpKeywords)));
  for (const line of meta.comments) fields.add('person', 'Comment', line);

  fields.add('software', 'Software', str(ifd0, TAG.software));
  fields.add('software', 'Computer', str(ifd0, TAG.hostComputer));

  if (meta.iptc)
    for (const [dataset, values] of meta.iptc) {
      const label = IPTC_LABELS[dataset];
      if (label) for (const value of values) fields.add(label[0], label[1], value);
    }

  if (xmp) {
    const shown = new Set<string>();
    for (const [key, group, label] of XMP_LABELS) {
      const values = xmp.props.get(key);
      if (!values) continue;
      shown.add(key);
      if (key === 'tiff:Make' || key === 'tiff:Model') continue;
      for (const value of values) fields.add(group, label, group === 'time' ? when(value) : value);
    }
    if (!fields.has('Camera'))
      fields.add(
        'camera',
        'Camera',
        deviceName(xmp.props.get('tiff:Make')?.[0], xmp.props.get('tiff:Model')?.[0]),
      );
    if (xmp.history.length) {
      const agents = [...new Set(xmp.history.flatMap((event) => event.agent ?? []))];
      const last = xmp.history.at(-1)?.when;
      const steps = `${xmp.history.length} ${xmp.history.length === 1 ? 'step' : 'steps'}`;
      fields.add(
        'software',
        'Edit history',
        `${steps}${agents.length ? ` in ${agents.join(', ')}` : ''}${last ? `, last on ${when(last)}` : ''}`,
      );
    }
    const more = [...xmp.props.keys()].filter((key) => !shown.has(key) && !XMP_QUIET.test(key)).length;
    if (more) fields.add('other', 'More XMP', `${more} more ${more === 1 ? 'property' : 'properties'}`);
  }

  for (const { key, value } of meta.texts) {
    const [group, label] = PNG_LABELS[key.toLowerCase()] ?? ['other', key];
    fields.add(group, label, group === 'time' ? (when(value) ?? value) : value);
  }

  if (tiff?.thumbnail)
    fields.add(
      'other',
      'Thumbnail',
      `A small copy of the photo (${bytesLabel(tiff.thumbnail)}). It can show the photo before it was cropped or edited.`,
    );

  // Keys are masked in the whole value first; only then is it shortened for the page.
  const list = (await maskKeys(fields.list)).map((field) => ({ ...field, value: short(field.value) }));
  list.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));
  return { fields: list, place, headline: headline(list, place) };
}

/**
 * Any field that holds a seed phrase or key shows the masked preview instead, and gets a "key" field of its own.
 * Labels are checked too: a PNG text chunk's own name is shown as its label.
 */
async function maskKeys(list: PhotoField[]): Promise<PhotoField[]> {
  const keys: PhotoField[] = [];
  for (const field of list)
    for (const part of ['label', 'value'] as const) {
      const findings = await findSecrets(field[part]);
      if (!findings.length) continue;
      field[part] = redact(field[part], findings);
      for (const finding of findings) {
        const value = `${finding.preview} in ${part === 'label' ? 'a field name' : field.label}`;
        // Two seeds can share a masked preview; the same line twice says nothing more.
        if (!keys.some((key) => key.label === finding.label && key.value === value))
          keys.push({ group: 'key', label: finding.label, value });
      }
    }
  return [...keys, ...list];
}

function headline(list: PhotoField[], place: Place | null): Headline {
  const get = (label: string) => list.find((field) => field.label === label)?.value;
  const key = list.find((field) => field.group === 'key');
  if (key) return { kind: 'key', title: 'Holds a key.', detail: key.value };
  if (place) return { kind: 'place', title: 'Shows where it was taken.', detail: coordinates(place) };
  const names = get('Place');
  if (names) return { kind: 'names', title: 'Names where it was taken.', detail: names };
  const serial = get('Serial number');
  if (serial) return { kind: 'serial', title: 'Names the exact camera.', detail: `Serial number ${serial}` };
  const person = get('Owner') ?? get('Artist') ?? get('Author') ?? get('Creator') ?? get('People tagged');
  if (person) return { kind: 'person', title: 'Names who took it.', detail: person };
  const camera = get('Camera');
  if (camera) return { kind: 'camera', title: 'Names the camera.', detail: camera };
  const taken = get('Taken') ?? get('Created');
  if (taken) return { kind: 'time', title: 'Says when it was taken.', detail: taken };
  const prompt = get('Prompt and settings') ?? get('Prompt (ComfyUI)');
  if (prompt) return { kind: 'software', title: 'Holds the prompt it was made with.', detail: prompt };
  const software = get('Software') ?? get('Made with');
  if (software) return { kind: 'software', title: 'Names the software.', detail: software };
  if (list.length)
    return {
      kind: 'other',
      title: 'Holds hidden details.',
      detail: `${list.length} ${list.length === 1 ? 'field' : 'fields'}`,
    };
  return {
    kind: 'none',
    title: 'Nothing hidden found.',
    detail: 'No location, camera, time or software inside.',
  };
}
