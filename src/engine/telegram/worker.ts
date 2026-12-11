import { serve } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import { type ReadNote, readExports } from '../export/read';
import { createTelegramTally, type TelegramScan } from './scan';

// The Telegram tool's Worker: reads every chat in the dropped export and scans each one for secrets.

serve<TelegramScan, ScanProgress>(async (files, { signal, progress }) => {
  const tally = createTelegramTally();
  const notes: ReadNote[] = [];
  const chats = readExports(files, {
    apps: ['telegram'],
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
