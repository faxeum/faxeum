import type { MeterCounts } from '../meter';
import { connect } from './jobs';
import type { ExportScan, ScanProgress } from './keys';

/**
 * Starts the export tool's Worker. Create it at page load: the Worker script is fetched then, before the
 * person drops anything. Its own module, so no other page bundles this Worker.
 */
export const createExportScan = (onMeter?: (counts: MeterCounts) => void) =>
  connect<ExportScan, ScanProgress>(
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    onMeter,
  );
