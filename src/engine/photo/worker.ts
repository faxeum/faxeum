// Reads and cleans one photo per message, off the main thread. Posts the report, the clean copy (transferred,
// not copied) and its CRC-32 for the ZIP. Errors carry our own plain message only, never file content.
import { installMeter } from '../meter';
import { PhotoError } from './blocks';
import { crc32 } from './crc32';
import { FORMATS, HEAD_BYTES, inspectPhoto, sniff, unsupported } from './index';

const post = (message: unknown, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void }).postMessage(
    message,
    transfer,
  );
const meter = installMeter();
// Known limit: one file is read whole into memory; 256 MB is far past any photo, and keeps a tab from running out.
const MAX_BYTES = 256 * 1024 * 1024;

self.addEventListener('message', async (event: MessageEvent<{ id: number; file: Blob }>) => {
  const { id, file } = event.data;
  meter.start();
  try {
    if (!file.size) throw new PhotoError('This file is empty.');
    // The format check reads 64 bytes, so a video dropped by mistake is never read whole.
    const kind = sniff(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
    if (!(kind in FORMATS)) throw new PhotoError(unsupported(kind));
    if (file.size > MAX_BYTES) throw new PhotoError('This file is over 256 MB, too big for a photo.');
    const { report, clean } = await inspectPhoto(new Uint8Array(await file.arrayBuffer()));
    const buffer = clean?.slice().buffer ?? null;
    post(
      { id, report, clean: buffer, crc: clean ? crc32(clean) : 0, meter: meter.read() },
      buffer ? [buffer] : [],
    );
  } catch (error) {
    post({ id, error: error instanceof PhotoError ? error.message : null, meter: meter.read() });
  }
});

post({ ready: true });
