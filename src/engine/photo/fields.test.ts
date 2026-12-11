import { describe, expect, it } from 'vitest';
import { budget } from '../budget';
import { gpsEntries, tiff, xmpPacket } from './build';
import { readTiff, TAG } from './exif';
import { coordinates, deviceName, emptyMeta, fieldsOf, type Meta, when } from './fields';
import { readXmp } from './xmp';

const meta = (patch: Partial<Meta>): Meta => ({ ...emptyMeta(), ...patch });
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

describe('when', () => {
  it('spells Exif and XMP dates the same way, with the zone when there is one', () => {
    expect(when('2026:12:01 09:41:07', '+01:00')).toBe('1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC+01:00)');
    expect(when('2026-12-01T09:41:07Z')).toBe('1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC)');
    expect(when('2026-12-01T09:41-0500')).toBe('1\u00a0Dec\u00a02026, 09:41\u00a0(UTC-05:00)');
    expect(when('2026-12-01')).toBe('1\u00a0Dec\u00a02026');
    expect(when('0000:00:00 00:00:00')).toBeNull();
    expect(when('    :  :     :  :  ')).toBeNull();
    expect(when('last summer')).toBe('last summer');
  });
});

describe('deviceName and coordinates', () => {
  it('leaves the maker out when the model already names it', () => {
    expect(deviceName('Apple', 'iPhone 15 Pro')).toBe('Apple iPhone 15 Pro');
    expect(deviceName('NIKON CORPORATION', 'NIKON D850')).toBe('NIKON D850');
    expect(deviceName('Canon', 'Canon EOS R5')).toBe('Canon EOS R5');
    expect(deviceName('', 'Pixel 9')).toBe('Pixel 9');
    expect(deviceName('Google', '')).toBe('Google');
  });

  it('rounds to four decimals with hemispheres', () => {
    expect(coordinates({ lat: 38.707512, lon: -9.136449 })).toBe('38.7075° N, 9.1364° W');
    expect(coordinates({ lat: -33.85681, lon: 151.21529 })).toBe('33.8568° S, 151.2153° E');
  });
});

describe('describe', () => {
  it('groups and labels what Exif holds, place first', async () => {
    const block = tiff({
      ifd0: [
        [TAG.make, 2, 'Faxeum'],
        [TAG.model, 2, 'Sample Camera'],
        [TAG.software, 2, 'Sample Editor 1.0'],
        [TAG.dateTime, 2, '2026:12:02 10:00:00'],
        [TAG.artist, 2, 'Sam Sample'],
        [TAG.xpAuthor, 1, new Uint8Array([...'Sam S'].flatMap((c) => [c.charCodeAt(0), 0]))],
      ],
      exif: [
        [TAG.dateTimeOriginal, 2, '2026:12:01 09:41:07'],
        [TAG.offsetTimeOriginal, 2, '+00:00'],
        [TAG.lensModel, 2, 'Sample Lens 26 mm'],
        [TAG.bodySerial, 2, 'SAMPLE-0042'],
        [TAG.ownerName, 2, 'Sam Sample'],
        [
          TAG.userComment,
          7,
          new Uint8Array([
            ...new TextEncoder().encode('ASCII\0\0\0'),
            ...new TextEncoder().encode('Balcony'),
          ]),
        ],
        [TAG.makerNote, 7, new Uint8Array(2048)],
      ],
      gps: [...gpsEntries(38.7075, -9.1364), [0x06, 5, [12, 1]], [0x11, 5, [180, 1]], [0x0d, 5, [36, 1]]],
      thumbnail: new Uint8Array(5000),
    });
    const { fields, place, headline } = await fieldsOf(meta({ tiff: readTiff(block) }));
    expect(headline).toEqual({
      kind: 'place',
      title: 'Shows where it was taken.',
      detail: '38.7075° N, 9.1364° W',
    });
    expect(place?.altitude).toBe(12);
    expect(fields.map((field) => [field.group, field.label, field.value])).toEqual([
      ['place', 'Coordinates', '38.7075° N, 9.1364° W'],
      ['place', 'Altitude', '12 m above sea level'],
      ['place', 'Facing', '180° (south)'],
      ['place', 'Moving at', '36 km/h'],
      ['time', 'Taken', '1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC+00:00)'],
      ['time', 'Last changed', '2\u00a0Dec\u00a02026, 10:00:00'],
      ['camera', 'Camera', 'Faxeum Sample Camera'],
      ['camera', 'Lens', 'Sample Lens 26 mm'],
      ['camera', 'Serial number', 'SAMPLE-0042'],
      ['camera', 'Maker notes', "2.0\u00a0KB of the maker's own data, which can hold the serial number"],
      ['person', 'Owner', 'Sam Sample'],
      ['person', 'Artist', 'Sam Sample'],
      ['person', 'Author', 'Sam S'],
      ['person', 'Comment', 'Balcony'],
      ['software', 'Software', 'Sample Editor 1.0'],
      [
        'other',
        'Thumbnail',
        'A small copy of the photo (4.9\u00a0KB). It can show the photo before it was cropped or edited.',
      ],
    ]);
  });

  it('reads XMP: place names, people, history, and counts the rest', async () => {
    const xmp = readXmp(
      xmpPacket(
        'photoshop:City="Lisbon" photoshop:Country="Portugal" xmp:CreatorTool="Sample Editor 1.0" ' +
          'xmp:CreateDate="2026-12-01T09:41:07+00:00" tiff:Make="Faxeum" tiff:Model="Sample Camera" ' +
          'xmp:Rating="5" xmp:Label="Blue"',
        '<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:when="2026-12-02T10:00:00Z" ' +
          'stEvt:softwareAgent="Sample Editor 1.0"/></rdf:Seq></xmpMM:History>' +
          '<mwg-rs:Name>Alex</mwg-rs:Name>',
      ),
    );
    const { fields, headline } = await fieldsOf(meta({ xmp }));
    const shown = Object.fromEntries(fields.map((field) => [field.label, field.value]));
    expect(headline).toMatchObject({ kind: 'names', detail: 'Lisbon · Portugal' });
    expect(shown).toMatchObject({
      Place: 'Lisbon · Portugal',
      Created: '1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC+00:00)',
      Camera: 'Faxeum Sample Camera',
      'People tagged': 'Alex',
      'Made with': 'Sample Editor 1.0',
      'Edit history': '1 step in Sample Editor 1.0, last on 2\u00a0Dec\u00a02026, 10:00:00\u00a0(UTC)',
      'More XMP': '2 more properties',
    });
  });

  it('picks the headline that matters most', async () => {
    const one = async (patch: Partial<Meta>) => (await fieldsOf(meta(patch))).headline;
    const ifd0 = (entries: Parameters<typeof tiff>[0]['ifd0']) => readTiff(tiff({ ifd0: entries }));
    expect(await one({ tiff: readTiff(tiff({ exif: [[TAG.bodySerial, 2, 'X1']] })) })).toMatchObject({
      kind: 'serial',
      detail: 'Serial number X1',
    });
    expect(await one({ tiff: ifd0([[TAG.model, 2, 'Pixel 9']]) })).toMatchObject({
      kind: 'camera',
      detail: 'Pixel 9',
    });
    expect(await one({ texts: [{ key: 'Author', value: 'Sam' }] })).toMatchObject({
      kind: 'person',
      detail: 'Sam',
    });
    expect(await one({ texts: [{ key: 'parameters', value: 'a cat, Steps: 20' }] })).toMatchObject({
      kind: 'software',
      title: 'Holds the prompt it was made with.',
    });
    expect(await one({ comments: ['hello'] })).toMatchObject({ kind: 'other', detail: '1 field' });
    expect(await one({})).toMatchObject({ kind: 'none', title: 'Nothing hidden found.' });
  });

  it('masks a seed phrase or key in any field and leads with it', async () => {
    const { fields, headline } = await fieldsOf(
      meta({ texts: [{ key: 'Comment', value: `backup: ${SEED}` }] }),
    );
    expect(headline.kind).toBe('key');
    const shown = fields.map((field) => field.value).join('\n');
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
    expect(fields[0]).toMatchObject({ group: 'key', label: 'Seed phrase (12 words)' });
    expect(fields[0]?.value).toMatch(/^le.*… .* in Comment$/);
  });

  it('masks a key in a field name too, and lists the same masked key once', async () => {
    // Built here so no key-shaped string is committed.
    const key = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
    const { fields, headline } = await fieldsOf(
      meta({
        texts: [
          { key: `OPENAI_API_KEY=${key}`, value: 'from my notes' },
          // Two different seeds from the BIP-39 test vectors that mask the same way: "le•••• … 12 words".
          {
            key: 'Comment',
            value: `${SEED}\nletter advice cage absurd amount doctor acoustic avoid letter advice cage above`,
          },
        ],
      }),
    );
    expect(headline.kind).toBe('key');
    const shown = fields.flatMap((field) => [field.label, field.value]).join('\n');
    expect(shown).not.toContain(key);
    expect(shown).not.toContain(key.slice(12, 28));
    expect(fields.find((field) => field.value === 'from my notes')?.label).toMatch(
      /^OPENAI_API_KEY=sk-proj-FA…/,
    );
    expect(fields.filter((field) => field.group === 'key').map((field) => field.value)).toEqual([
      expect.stringMatching(/^sk-proj-FA….* in a field name$/),
      expect.stringMatching(/^le.* in Comment$/),
    ]);
  });

  it('spells the satellite time like every other time', async () => {
    const block = tiff({
      gps: [...gpsEntries(38.7075, -9.1364), [0x07, 5, [9, 1, 41, 1, 7, 1]], [0x1d, 2, '2026:12:01']],
    });
    const { fields } = await fieldsOf(meta({ tiff: readTiff(block) }));
    expect(fields.find((field) => field.label === 'Satellite time')?.value).toBe(
      '1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC)',
    );
  });

  it('spells the PNG last-changed time like every other time', async () => {
    const { fields } = await fieldsOf(meta({ changed: '2026-12-01T09:41:07Z' }));
    expect(fields[0]?.value).toBe('1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC)');
  });

  it('shows a time once when XMP repeats it without the zone', async () => {
    const block = tiff({
      exif: [
        [TAG.dateTimeOriginal, 2, '2026:12:01 09:41:07'],
        [TAG.offsetTimeOriginal, 2, '+11:00'],
      ],
    });
    const xmp = readXmp(xmpPacket('exif:DateTimeOriginal="2026-12-01T09:41:07"'));
    const { fields } = await fieldsOf(meta({ tiff: readTiff(block), xmp }));
    expect(fields.find((field) => field.label === 'Taken')?.value).toBe(
      '1\u00a0Dec\u00a02026, 09:41:07\u00a0(UTC+11:00)',
    );
  });

  it('reads thousands of comments quickly, and each one once', async () => {
    const notes = Array.from({ length: 10_000 }, (_, i) => `note ${i}`);
    const started = performance.now();
    const { fields } = await fieldsOf(meta({ comments: [...notes, ...notes] }));
    expect(performance.now() - started).toBeLessThan(budget(1_000));
    const joined = notes.join(' · ');
    expect(fields).toEqual([
      {
        group: 'person',
        label: 'Comment',
        value: `${joined.slice(0, 160).trimEnd()}… (${joined.length.toLocaleString('en-US')} characters)`,
      },
    ]);
  });

  it('drops bidi overrides, so a value shows its letters in stored order', async () => {
    const { fields } = await fieldsOf(meta({ comments: ['id=1 \u202eevil\u202c ok'] }));
    expect(fields[0]?.value).toBe('id=1 evil ok');
  });

  it('shortens long values and says how long they were', async () => {
    const { fields } = await fieldsOf(meta({ texts: [{ key: 'workflow', value: 'x'.repeat(5000) }] }));
    expect(fields[0]?.value).toBe(`${'x'.repeat(160)}… (5,000 characters)`);
  });
});
