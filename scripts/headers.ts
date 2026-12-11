import { writeFileSync } from 'node:fs';
import { headersFile } from '../src/engine/policy.ts';

writeFileSync(new URL('../public/_headers', import.meta.url), headersFile());
