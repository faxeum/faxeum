import { connect } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import type { MeterCounts } from '../meter';
import type { YearData } from './count';

/** Starts the year tool's Worker. Create it at page load, so its script is fetched before anything is dropped. */
export const createYearCount = (onMeter?: (counts: MeterCounts) => void) =>
  connect<YearData, ScanProgress>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    onMeter,
  );
