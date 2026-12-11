import { installMeter } from './meter';
import { type ScanMode, scanText } from './scan';

const post = (message: unknown) =>
  (self as unknown as { postMessage(message: unknown): void }).postMessage(message);
const meter = installMeter();

self.addEventListener(
  'message',
  async (event: MessageEvent<{ id: number; text: string; mode: ScanMode }>) => {
    const { id, text, mode } = event.data;
    meter.start();
    try {
      post({ id, result: await scanText(text, mode), meter: meter.read() });
    } catch (error) {
      // The name only: an error message could quote the pasted text.
      post({ id, error: error instanceof Error ? error.name : 'Error', meter: meter.read() });
    }
  },
);

post({ ready: true });
