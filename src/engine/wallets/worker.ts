import { serve } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import { scanFiles, type WalletScan } from './scan';

// The wallet tool's Worker: reads every chat in the dropped files and indexes every address they name.

serve<WalletScan, ScanProgress>(scanFiles);
