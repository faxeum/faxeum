// A reader for the XMP packets photos carry. It is not a general XML parser: it collects every simple
// property, in attribute form (xmp:CreatorTool="…") and element form (<xmp:CreatorTool>…</…>), the items of
// rdf:Seq/Bag/Alt lists, and the editing history. That is all that is shown; the whole packet is removed anyway.

export interface XmpEvent {
  action?: string;
  when?: string;
  agent?: string;
}

export interface Xmp {
  /** "prefix:Name" -> values, in the order they appear. */
  props: Map<string, string[]>;
  history: XmpEvent[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const point = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
const decode = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => point(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => point(Number(digits)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const NAME = '([A-Za-z_][\\w.-]*):([A-Za-z_][\\w.-]*)';
// Structure and namespace bookkeeping, not facts about the photo.
const SKIP = /^(xmlns|rdf|x|xml|stEvt|stRef):/;

// Known limit: the first 100 values of a property are kept. A card shows far fewer, and Photoshop can pile tens of
// thousands into DocumentAncestors: checking each new value against all of them took tens of seconds.
const MAX_VALUES = 100;

function add(props: Map<string, string[]>, key: string, value: string) {
  if (SKIP.test(key) || !value) return;
  const list = props.get(key);
  if (!list) props.set(key, [value]);
  else if (list.length < MAX_VALUES && !list.includes(value)) list.push(value);
}

function eventOf(chunk: string): XmpEvent {
  const field = (name: string) => {
    const match =
      chunk.match(new RegExp(`stEvt:${name}\\s*=\\s*"([^"]*)"`)) ??
      chunk.match(new RegExp(`stEvt:${name}\\s*=\\s*'([^']*)'`)) ??
      chunk.match(new RegExp(`<stEvt:${name}>([^<]*)</stEvt:${name}>`));
    return match?.[1] ? decode(match[1]) : undefined;
  };
  return { action: field('action'), when: field('when'), agent: field('softwareAgent') };
}

export function readXmp(packet: string): Xmp {
  const props = new Map<string, string[]>();
  // Lists first: <dc:creator><rdf:Seq><rdf:li>Sam</rdf:li></rdf:Seq></dc:creator>.
  const lists = new RegExp(
    `<${NAME}(?:\\s[^>]*)?>\\s*<rdf:(Seq|Bag|Alt)>([\\s\\S]*?)</rdf:\\3>\\s*</\\1:\\2>`,
    'g',
  );
  for (const [, prefix, name, , items = ''] of packet.matchAll(lists))
    for (const [, item = ''] of items.matchAll(/<rdf:li(?:\s[^>]*)?>([^<]*)<\/rdf:li>/g))
      add(props, `${prefix}:${name}`, decode(item));
  for (const [, prefix, name, , double, single] of packet.matchAll(
    new RegExp(`\\s${NAME}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'g'),
  ))
    add(props, `${prefix}:${name}`, decode(double ?? single ?? ''));
  for (const [, prefix, name, value = ''] of packet.matchAll(
    new RegExp(`<${NAME}(?:\\s[^>]*)?>([^<]*)</\\1:\\2>`, 'g'),
  ))
    add(props, `${prefix}:${name}`, decode(value));

  const block = packet.match(/<xmpMM:History>([\s\S]*?)<\/xmpMM:History>/)?.[1] ?? '';
  const history = block
    .split(/<rdf:li\b/)
    .slice(1)
    .map(eventOf)
    .filter((event) => event.action || event.when || event.agent);
  return { props, history };
}

/** "38,42.45N" or "38,42,27N" (how XMP writes Exif GPS) as signed decimal degrees. */
export function xmpDegrees(value: string | undefined): number {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/i);
  if (!match) return NaN;
  const [, deg = '0', min = '0', sec = '0', hemisphere = 'N'] = match;
  const degrees = Number(deg) + Number(min) / 60 + Number(sec) / 3600;
  return /[SW]/i.test(hemisphere) ? -degrees : degrees;
}
