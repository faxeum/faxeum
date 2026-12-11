import { describe, expect, it } from 'vitest';
import { budget } from '../budget';
import { xmpPacket } from './build';
import { readXmp, xmpDegrees } from './xmp';

describe('readXmp', () => {
  it('reads attribute and element properties, lists and entities', () => {
    const xmp = readXmp(
      xmpPacket(
        'xmp:CreatorTool="Sample Editor 1.0" photoshop:City="Lisbon" exif:GPSLatitude="38,42.45N"',
        '<photoshop:Country>Portugal</photoshop:Country>' +
          '<dc:creator><rdf:Seq><rdf:li>Sam &amp; Co</rdf:li><rdf:li>&#x5A;o&#235;</rdf:li></rdf:Seq></dc:creator>' +
          '<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">© Sam</rdf:li></rdf:Alt></dc:rights>',
      ),
    );
    expect(xmp.props.get('xmp:CreatorTool')).toEqual(['Sample Editor 1.0']);
    expect(xmp.props.get('photoshop:City')).toEqual(['Lisbon']);
    expect(xmp.props.get('photoshop:Country')).toEqual(['Portugal']);
    expect(xmp.props.get('dc:creator')).toEqual(['Sam & Co', 'Zoë']);
    expect(xmp.props.get('dc:rights')).toEqual(['© Sam']);
    expect(xmp.props.has('xmlns:xmp')).toBe(false);
    expect(xmp.props.has('rdf:about')).toBe(false);
  });

  it('reads the editing history in both forms', () => {
    const attributes = readXmp(
      xmpPacket(
        '',
        '<xmpMM:History><rdf:Seq>' +
          '<rdf:li stEvt:action="created" stEvt:when="2026-12-01T09:41:07+01:00" stEvt:softwareAgent="Editor A"/>' +
          '<rdf:li stEvt:action="saved" stEvt:when="2026-12-02T10:00:00Z" stEvt:softwareAgent="Editor B"/>' +
          '</rdf:Seq></xmpMM:History>',
      ),
    );
    expect(attributes.history).toEqual([
      { action: 'created', when: '2026-12-01T09:41:07+01:00', agent: 'Editor A' },
      { action: 'saved', when: '2026-12-02T10:00:00Z', agent: 'Editor B' },
    ]);
    const elements = readXmp(
      '<xmpMM:History><rdf:Seq><rdf:li rdf:parseType="Resource"><stEvt:action>saved</stEvt:action>' +
        '<stEvt:softwareAgent>Editor C</stEvt:softwareAgent></rdf:li></rdf:Seq></xmpMM:History>',
    );
    expect(elements.history).toEqual([{ action: 'saved', when: undefined, agent: 'Editor C' }]);
    expect(elements.props.has('stEvt:action')).toBe(false);
  });

  it('keeps the first 100 values of a property, so a huge list reads fast', () => {
    const list = Array.from({ length: 60_000 }, (_, i) => `<rdf:li>xmp.did:${i}</rdf:li>`).join('');
    const started = performance.now();
    const { props } = readXmp(
      `<photoshop:DocumentAncestors><rdf:Bag>${list}</rdf:Bag></photoshop:DocumentAncestors>`,
    );
    expect(performance.now() - started).toBeLessThan(budget(1_000));
    expect(props.get('photoshop:DocumentAncestors')).toHaveLength(100);
  });

  it('never throws on broken entities or text that is not XML', () => {
    expect(readXmp('<a:b>&#xFFFFFFF;&#0;</a:b>').props.get('a:b')).toBeUndefined();
    expect(readXmp('not xml at all <<<').props.size).toBe(0);
  });
});

describe('xmpDegrees', () => {
  it('reads XMP GPS coordinates', () => {
    expect(xmpDegrees('38,42.45N')).toBeCloseTo(38.7075, 6);
    expect(xmpDegrees('9,8,11.04W')).toBeCloseTo(-9.1364, 4);
    expect(xmpDegrees('33,51.408S')).toBeCloseTo(-33.8568, 4);
    expect(xmpDegrees('nonsense')).toBeNaN();
    expect(xmpDegrees(undefined)).toBeNaN();
  });
});
