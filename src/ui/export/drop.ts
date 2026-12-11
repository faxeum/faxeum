import { useEffect, useState } from 'react';

// Files dropped anywhere on a tool page, folders included: Telegram's export is a folder, and Safari unzips a
// downloaded ZIP into one on its own.

// Inside a folder, only what can hold chats: a ZIP or a JSON file, not the photos and pages beside them.
const WANTED = /\.(?:json|zip)$/i;

const fileOf = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject)).catch(() => null);
const batchOf = (reader: FileSystemDirectoryReader) =>
  new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject)).catch(() => []);

/** The ZIP and JSON files in a folder and the folders inside it. A file the browser can't open is left out. */
export async function filesIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    if (!WANTED.test(entry.name) || entry.name.startsWith('._')) return [];
    const file = await fileOf(entry as FileSystemFileEntry);
    return file ? [file] : [];
  }
  if (!entry.isDirectory || entry.name === '__MACOSX') return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const entries: FileSystemEntry[] = [];
  // a big folder comes in batches, then an empty one
  for (let batch = await batchOf(reader); batch.length; batch = await batchOf(reader)) entries.push(...batch);
  return (await Promise.all(entries.map(filesIn))).flat();
}

/** A drop's files, each folder's ZIP and JSON files in its place. folder: the drop held at least one. */
async function dropped(data: DataTransfer): Promise<{ files: File[]; folder: boolean }> {
  // Read while the event lasts: the browser empties the drop once it is over.
  const items = [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => ({ entry: item.webkitGetAsEntry?.() ?? null, file: item.getAsFile() }));
  if (!items.some(({ entry }) => entry?.isDirectory)) return { files: [...data.files], folder: false };
  const files = await Promise.all(
    items.map(({ entry, file }) => (entry?.isDirectory ? filesIn(entry) : file ? [file] : [])),
  );
  return { files: files.flat(), folder: true };
}

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

/**
 * Files dropped anywhere on the page are read, never opened by the browser in place of the page.
 * Returns whether files are being dragged over it.
 */
export function useDrop(onDrop: (files: File[], folder: boolean) => void): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const dragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const dragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !hasFiles(event)) return;
      event.preventDefault();
      setOver(false);
      void dropped(event.dataTransfer).then(({ files, folder }) => onDrop(files, folder));
    };
    window.addEventListener('dragover', dragOver);
    window.addEventListener('dragleave', dragLeave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', dragOver);
      window.removeEventListener('dragleave', dragLeave);
      window.removeEventListener('drop', drop);
    };
  }, [onDrop]);
  return over;
}
