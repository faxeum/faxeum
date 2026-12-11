import {
  exifSegment,
  gpsEntries,
  insertSegments,
  tiff,
  xmpPacket,
  xmpSegment,
} from '../../engine/photo/build';
import { TAG } from '../../engine/photo/exif';

/** A made-up dusk over a river, drawn on a canvas: the sample's pixels. */
function paint(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  const horizon = height * 0.62;
  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#1d2340');
  sky.addColorStop(0.6, '#8a4b5a');
  sky.addColorStop(1, '#f0a35e');
  g.fillStyle = sky;
  g.fillRect(0, 0, width, horizon);
  const sun = g.createRadialGradient(width * 0.68, horizon, 0, width * 0.68, horizon, height * 0.5);
  sun.addColorStop(0, 'rgba(255, 214, 120, 0.95)');
  sun.addColorStop(0.12, 'rgba(255, 190, 110, 0.55)');
  sun.addColorStop(1, 'rgba(255, 190, 110, 0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, width, horizon);
  const river = g.createLinearGradient(0, horizon, 0, height);
  river.addColorStop(0, '#6b4656');
  river.addColorStop(1, '#141a2c');
  g.fillStyle = river;
  g.fillRect(0, horizon, width, height - horizon);
  g.fillStyle = 'rgba(255, 205, 130, 0.5)';
  for (let i = 0; i < 14; i++) {
    const y = horizon + 6 + i * i * 1.6;
    const w = width * (0.05 + i * 0.012);
    g.fillRect(width * 0.68 - w / 2, y, w, 2 + i * 0.3);
  }
  // A far bank of low buildings.
  g.fillStyle = '#20192a';
  let x = 0;
  for (let i = 0; x < width; i++) {
    const w = 18 + ((i * 37) % 46);
    const h = 10 + ((i * 53) % 38);
    g.fillRect(x, horizon - h, w, h + 2);
    x += w;
  }
  return canvas;
}

const jpegOf = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject) : reject(),
      'image/jpeg',
      quality,
    ),
  );

/**
 * Sam's photo from Lisbon, made in this tab: a drawing, with a made-up camera, serial number, owner and editor,
 * and a position on a public square. Nothing in it is anyone's real data.
 */
export async function samplePhoto(): Promise<File> {
  const [image, thumbnail] = await Promise.all([
    jpegOf(paint(1200, 800), 0.86),
    jpegOf(paint(160, 107), 0.7),
  ]);
  const exif = tiff({
    ifd0: [
      [TAG.make, 2, 'Faxeum'],
      [TAG.model, 2, 'Sample Camera'],
      [TAG.software, 2, 'Sample Editor 2.1'],
      [TAG.dateTime, 2, '2026:12:01 18:05:44'],
    ],
    exif: [
      [TAG.dateTimeOriginal, 2, '2026:12:01 17:42:09'],
      [TAG.offsetTimeOriginal, 2, '+00:00'],
      [TAG.lensModel, 2, 'Sample Lens 26 mm f/1.8'],
      [TAG.bodySerial, 2, 'SAMPLE-0042'],
      [TAG.ownerName, 2, 'Sam Sample'],
    ],
    gps: [
      ...gpsEntries(38.7075, -9.1364),
      [0x05, 1, new Uint8Array([0])],
      [0x06, 5, [7, 1]],
      [0x07, 5, [17, 1, 42, 1, 9, 1]],
      [0x10, 2, 'T'],
      [0x11, 5, [190, 1]],
      [0x1d, 2, '2026:12:01'],
    ],
    thumbnail,
  });
  const xmp = xmpPacket(
    'xmp:CreatorTool="Sample Editor 2.1" photoshop:City="Lisbon" photoshop:Country="Portugal"',
    '<xmpMM:History><rdf:Seq>' +
      '<rdf:li stEvt:action="saved" stEvt:when="2026-12-01T18:01:12+00:00" stEvt:softwareAgent="Sample Editor 2.1"/>' +
      '<rdf:li stEvt:action="saved" stEvt:when="2026-12-01T18:05:44+00:00" stEvt:softwareAgent="Sample Editor 2.1"/>' +
      '</rdf:Seq></xmpMM:History>',
  );
  const bytes = insertSegments(image, [exifSegment(exif), xmpSegment(xmp)]);
  return new File([bytes as Uint8Array<ArrayBuffer>], 'sam-lisbon.jpg', { type: 'image/jpeg' });
}
