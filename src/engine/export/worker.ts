import { serve } from './jobs';
import { createTally, type ExportScan, type ScanProgress } from './keys';
import { type ReadNote, readExports } from './read';

// The export tool's Worker: reads every chat in the dropped files and scans each one for secrets.

serve<ExportScan, ScanProgress>(async (files, { signal, progress }) => {
  const tally = createTally();
  const notes: ReadNote[] = [];
  const chats = readExports(files, {
    signal,
    onNote: (note) => notes.push(note),
    onProgress: (read) => progress({ ...read, found: tally.found }),
  });
  for await (const conversation of chats) await tally.add(conversation);
  return tally.result(
    notes,
    files.map((file) => file.name),
  );
});
