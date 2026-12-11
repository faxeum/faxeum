import { type ChangeEvent, useEffect, useEffectEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { installMeter, primeAssets } from '../../engine/meter';
import { createPhotoReader, UNREADABLE } from '../../engine/photo/client';
import { cleanName, SUPPORTED } from '../../engine/photo/index';
import { zipStored } from '../../engine/photo/zip';
import { reveal } from '../keys/parts';
import { type Card, PhotoCard, save } from '../photo/card';
import { samplePhoto } from '../photo/sample';
import { mount, useSite } from '../shell';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const reader = createPhotoReader((counts) => meter.absorb('worker', counts));
const ready = Promise.all([reader.ready, primeAssets(document)]);

// A no-break space keeps a number on the same line as its noun.
const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')}\u00a0${n === 1 ? one : many}`;

// What each format's clean copy leaves out, as src/engine/photo does it.
const FORMAT_NOTES = [
  {
    name: 'JPEG',
    removed:
      'Exif, XMP, IPTC and Photoshop blocks, comments, Content Credentials, other maker blocks, and any extra images or video after the photo. An HDR photo comes back in standard range: its HDR layer is one of those extra images.',
  },
  {
    name: 'PNG',
    removed:
      'The eXIf, tEXt, zTXt, iTXt and tIME chunks, Content Credentials, and anything after the image ends.',
  },
  { name: 'WebP', removed: 'The EXIF and XMP chunks and Content Credentials. The header is fixed to match.' },
  {
    name: 'HEIC and AVIF',
    removed:
      'The Exif and XMP items and Content Credentials, blanked where they sit, so the file keeps its size and layout. A file that stores them some other way gets no copy, and its card says so.',
  },
] as const;

interface Job {
  key: number;
  file: File;
  thumb: string;
}

function DropIcon() {
  return (
    <svg className="drop-icon" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="6" y="14" width="36" height="28" rx="4" />
      <path d="m6 36 10-9 8 7 6-5 12 10" />
      <circle cx="33" cy="23" r="3" />
      <path d="M24 2v13m-5-5 5 5 5-5" />
    </svg>
  );
}

function Photo() {
  const site = useSite();
  const [cards, setCards] = useState<Card[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [slow, setSlow] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const foundRef = useRef<HTMLElement>(null);
  const work = useRef({ queue: [] as Job[], running: false, done: 0, total: 0, stopped: 0, next: 0 });

  const update = (key: number, change: Partial<Card>) =>
    setCards((list) => list.map((card) => (card.key === key ? { ...card, ...change } : card)));

  // One photo at a time through the Worker, so Stop only has to empty the queue.
  async function pump() {
    const w = work.current;
    w.running = true;
    const timer = window.setTimeout(() => setSlow(true), 300);
    while (w.queue.length) {
      const job = w.queue.shift() as Job;
      setProgress({ done: w.done, total: w.total });
      let change: Partial<Card>;
      try {
        const { report, clean, crc } = await reader.read(job.file);
        change = {
          state: 'done',
          report,
          clean: clean && { name: cleanName(job.file.name, report.format), blob: clean, crc },
        };
      } catch (error) {
        change = { state: 'error', error: error instanceof Error ? error.message : UNREADABLE };
      }
      if (w.done++) update(job.key, change);
      else {
        // Focus moves once the first card shows its result, so a screen reader lands on what was found.
        flushSync(() => update(job.key, change));
        reveal(foundRef.current);
      }
    }
    if (w.stopped) setNote(`Stopped: ${w.done} of ${count(w.done + w.stopped, 'photo')} read.`);
    window.clearTimeout(timer);
    Object.assign(w, { running: false, done: 0, total: 0, stopped: 0 });
    setProgress(null);
    setSlow(false);
  }

  // The photo being read finishes (well under a second); the ones still waiting are dropped with their cards.
  function stop() {
    const w = work.current;
    const left = w.queue.splice(0);
    for (const job of left) URL.revokeObjectURL(job.thumb);
    const gone = new Set(left.map((job) => job.key));
    setCards((list) => list.filter((card) => !gone.has(card.key)));
    w.stopped += left.length;
    // Stop goes away once that photo is done; focus waits on the results, not on a button that is gone.
    foundRef.current?.focus({ preventScroll: true });
  }

  function add(files: readonly File[]) {
    if (!files.length) return;
    const w = work.current;
    const jobs = files.map((file) => ({ key: w.next++, file, thumb: URL.createObjectURL(file) }));
    setCards((list) => [
      ...list,
      ...jobs.map(({ key, file, thumb }) => ({
        key,
        name: file.name || 'photo',
        size: file.size,
        thumb,
        state: 'reading' as const,
      })),
    ]);
    w.queue.push(...jobs);
    w.total += jobs.length;
    setNote(null);
    if (!w.running) void pump();
  }

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    add([...(event.target.files ?? [])]);
    // The same photo can be chosen again.
    event.target.value = '';
  };

  const sample = async () => {
    if (drawing) return;
    setDrawing(true);
    try {
      add([await samplePhoto()]);
    } catch {
      setNote("This browser couldn't draw the sample photo.");
    } finally {
      setDrawing(false);
    }
  };

  const clear = () => {
    for (const card of cards) URL.revokeObjectURL(card.thumb);
    setCards([]);
    setNote(null);
    // Clear goes with the cards; focus goes back to the picker, ready for the next photos.
    document.getElementById('photos')?.focus();
  };

  const copies = cards.flatMap((card) => (card.clean ? [card.clean] : []));
  const saveAll = () => {
    try {
      save('photos-clean.zip', zipStored(copies.map(({ name, blob, crc }) => ({ name, data: blob, crc }))));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setNote('Too much for one ZIP. Download the photos one by one.');
    }
  };

  // Photos dropped anywhere on the page count, so a near miss never opens the photo in place of the page.
  const onDrop = useEffectEvent((files: File[]) => {
    if (site.isReady) add(files);
  });
  useEffect(() => {
    let depth = 0;
    const holdsFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    const enter = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      depth++;
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const hover = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const drop = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      onDrop([...(event.dataTransfer?.files ?? [])]);
    };
    const events = { dragenter: enter, dragleave: leave, dragover: hover, drop } as const;
    for (const [type, listener] of Object.entries(events))
      window.addEventListener(type, listener as EventListener);
    return () => {
      for (const [type, listener] of Object.entries(events))
        window.removeEventListener(type, listener as EventListener);
    };
  }, []);

  const read = cards.filter((card) => card.report);
  const failed = cards.filter((card) => card.state === 'error').length;
  const details = read.reduce((sum, card) => sum + (card.report?.fields.length ?? 0), 0);
  const places = read.filter((card) => card.report?.place).length;
  const summary = [
    read.length ? `${details === 1 ? 'detail' : 'details'} found in ${count(read.length, 'photo')}.` : '',
    places
      ? `${count(places, 'photo')} ${places === 1 ? 'shows where it was' : 'show where they were'} taken.`
      : '',
    copies.length ? `${count(copies.length, 'clean copy', 'clean copies')} ready.` : '',
    failed ? `${count(failed, 'file')} couldn't be read.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const status = progress
    ? slow
      ? `Reading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
      : ''
    : (note ?? '');

  return (
    <main className="page tool photo-page">
      <header className="page-head">
        <p className="kicker">Photo cleaner</p>
        <h1 className="h1">
          What your photo <em>says</em> before you upload it.
        </h1>
        <p className="lede">
          A photo can carry where it was taken, the camera's serial number and the minute you took it. Drop
          one, see what's inside, and get a copy without it, pixels untouched. Nothing leaves this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="drop-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="drop-title">
            Drop your photos.
          </h2>
        </div>
        <div className="split">
          <div>
            <input
              id="photos"
              className="sr-only photo-input"
              type="file"
              multiple
              data-testid="file"
              disabled={!site.isReady}
              aria-describedby="photos-hint"
              onChange={choose}
            />
            <label className="drop" htmlFor="photos" data-over={over || undefined} data-testid="drop">
              <DropIcon />
              <b>Drop photos here</b>
              <span>or choose them from your device</span>
              <span className="label">{SUPPORTED}</span>
            </label>
            <div className="actions">
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="sample"
                disabled={!site.isReady}
                aria-disabled={drawing || undefined}
                onClick={() => void sample()}
              >
                Try a sample photo
              </button>
            </div>
            <p className="hint" id="photos-hint">
              As many as you like, read one by one. The sample is made up: a drawing labeled as Sam's photo
              from Lisbon, with a fake camera and serial number.
            </p>
          </div>

          <aside className="side" aria-label="How it works">
            <h3 className="label">What happens when you drop a photo</h3>
            <ol className="notes">
              <li>
                Faxeum reads the blocks hidden in the file, here in this tab: Exif, XMP, IPTC and comments.
              </li>
              <li>
                It shows what they say, then makes a copy without them. The image data is copied byte for
                byte.
              </li>
              <li>
                The copy is read again before you get it. If a location is still in it, you get no copy.
              </li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
            <h3 className="label notes-title">Before you upload</h3>
            <ul className="cautions">
              <li>
                <span className="dot" />
                Phones often remove the location on upload; computers don't.
              </li>
              <li>
                <span className="dot" />
                Faxeum can't hide what the picture shows: faces, street signs, the view from a window.
              </li>
              <li>
                <span className="dot" />
                The copy keeps the photo's file name, and names like IMG_20261130_090807 hold the date and
                time.
              </li>
            </ul>
          </aside>
        </div>
      </section>

      <section className="section" ref={foundRef} tabIndex={-1} aria-labelledby="found-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="found-title">
            What they give away.
          </h2>
        </div>
        {cards.length > 0 && (
          <div className="photo-sum">
            <p className="found-sum" data-testid="photo-summary">
              {read.length > 0 && <b>{details}</b>}
              <span>{summary || 'Reading your photos.'}</span>
            </p>
            <div className="photo-sum-actions">
              {progress ? (
                slow &&
                progress.total > 1 && (
                  <button type="button" className="btn btn-sm btn-ghost" data-testid="stop" onClick={stop}>
                    Stop
                  </button>
                )
              ) : (
                <>
                  {copies.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-accent"
                      data-testid="download-all"
                      onClick={saveAll}
                    >
                      Download all ({copies.length})
                    </button>
                  )}
                  <button type="button" className="btn btn-sm btn-ghost" data-testid="clear" onClick={clear}>
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        <p className="status photo-status" aria-live="polite" data-testid="status">
          {status}
        </p>
        {/* The summary above isn't a live region: a finished read is said here, once. */}
        <p className="sr-only" aria-live="polite" data-testid="read-done">
          {progress || !summary ? '' : `${read.length ? `${details} ` : ''}${summary}`}
        </p>
        {cards.length > 0 ? (
          <div className="photos">
            {cards.map((card) => (
              <PhotoCard key={card.key} card={card} />
            ))}
          </div>
        ) : (
          <p className="empty">
            <span className="dot" />
            Nothing read yet. Drop a photo in step 1, or try the sample.
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="rules-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="rules-title">
            What it removes and keeps.
          </h2>
        </div>
        <div className="facts">
          <div className="fact">
            <h3 className="fact-name">Left out of your copy</h3>
            <p>
              Where and when it was taken, the camera and its serial number, the owner, the editing history,
              comments, and the hidden preview, which can show the photo before it was cropped.
            </p>
          </div>
          <div className="fact">
            <h3 className="fact-name">Kept as it was</h3>
            <p>
              Every pixel: the image data is copied byte for byte, never re-saved. The color profile, so
              colors look the same, and the rotation, so the photo stays upright.
            </p>
          </div>
          <div className="fact">
            <h3 className="fact-name">Not hidden</h3>
            <p>
              What the picture itself shows. Faces, street signs, screens and the view from a window stay as
              they are. Crop them out before you upload if they matter.
            </p>
          </div>
        </div>
        <h3 className="h3 formats-title">By format</h3>
        <ul className="formats">
          {FORMAT_NOTES.map((format) => (
            <li key={format.name}>
              <span className="label">{format.name}</span>
              <span>{format.removed}</span>
            </li>
          ))}
        </ul>
        <p className="fine">
          Faxeum tells a format by its bytes, not its name. GIF, TIFF, camera raw and JPEG XL files aren't
          supported yet.
        </p>
      </section>
    </main>
  );
}

mount('photo', { meter, scanner: null, ready }, <Photo />);
