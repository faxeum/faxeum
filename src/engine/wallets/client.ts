import { connect } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import type { MeterCounts } from '../meter';
import type { WalletScan } from './scan';

/** Starts the wallet tool's Worker. Create it at page load, so its script is fetched before anything is dropped. */
export const createWalletScan = (onMeter?: (counts: MeterCounts) => void) =>
  connect<WalletScan, ScanProgress>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    onMeter,
  );
