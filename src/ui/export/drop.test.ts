import { expect, test } from 'vitest';
import { filesIn } from './drop';

// Folders as the browser hands them over: entries, read in batches.
const file = (name: string, broken = false) =>
  ({
    isFile: true,
    isDirectory: false,
    name,
    file: (resolve: (file: File) => void, reject: (error: Error) => void) =>
      broken ? reject(new Error('gone')) : resolve(new File(['{}'], name)),
  }) as unknown as FileSystemEntry;

const folder = (name: string, children: FileSystemEntry[]) =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      // two at a time, then an empty batch, like Chrome's 100 at a time
      let at = 0;
      return {
        readEntries: (resolve: (entries: FileSystemEntry[]) => void) => {
          resolve(children.slice(at, at + 2));
          at += 2;
        },
      };
    },
  }) as unknown as FileSystemEntry;

test('a dropped folder gives its ZIP and JSON files, the folders inside it too, and nothing else', async () => {
  const telegram = folder('DataExport_2025-12-01', [
    file('result.json'),
    file('export_results.html'),
    folder('chats', [folder('chat_001', [file('photo_1.jpg'), file('messages.html')])]),
    folder('__MACOSX', [file('._result.json')]),
    file('._result.json'),
    file('Notes.ZIP'),
    file('unreadable.json', true),
  ]);
  const files = await filesIn(telegram);
  expect(files.map((found) => found.name).sort()).toEqual(['Notes.ZIP', 'result.json']);
  expect(await filesIn(folder('empty', []))).toEqual([]);
});
