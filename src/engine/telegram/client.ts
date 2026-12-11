import { connect } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import type { MeterCounts } from '../meter';
import type { TelegramScan } from './scan';

/** Starts the Telegram tool's Worker. Create it at page load, so its script is fetched before anything is dropped. */
export const createTelegramScan = (onMeter?: (counts: MeterCounts) => void) =>
  connect<TelegramScan, ScanProgress>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    onMeter,
  );
