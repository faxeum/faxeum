import { serve } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import { type ReadNote, readExports } from '../export/read';
import { createYearTally, type YearData } from './count';

// The year tool's Worker: reads every chat in the dropped exports and keeps only counts and times.

serve<YearData, ScanProgress>(async (files, { signal, progress }) => {
  const tally = createYearTally();
  const notes: ReadNote[] = [];
  const chats = readExports(files, {
    signal,
    onNote: (note) => notes.push(note),
    onProgress: (read) => progress({ ...read, found: tally.found }),
  });
  for await (const chat of chats) await tally.add(chat);
  return tally.result(
    notes,
    files.map((file) => file.name),
  );
});
