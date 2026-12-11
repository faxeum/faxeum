import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCopy,
  CHATGPT_LIMITS,
  type KeptFact,
  mergeFacts,
  PASTE_STEPS_CHECKED,
  pasteBlocks,
} from '../../engine';
import { CopyButton } from '../keys/parts';
import { day } from '../watch/time';

function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Saves a file and says so on the button for a moment; the phone's own notice is easy to miss. */
function DownloadButton({
  name,
  type,
  text,
  label,
  className,
  disabled,
}: {
  name: string;
  type: string;
  text: string;
  label: string;
  className: string;
  disabled: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const save = () => {
    download(name, type, text);
    setSaved(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaved(false), 2200);
  };
  return (
    <button
      type="button"
      className={`${className} copy`}
      data-state={saved ? 'done' : 'idle'}
      disabled={disabled}
      onClick={save}
    >
      <span className="copy-idle">{label}</span>
      <span className="copy-done" aria-hidden="true">
        Saved
      </span>
      <span className="sr-only" role="status">
        {saved ? `${name} saved to your device` : ''}
      </span>
    </button>
  );
}

/** The first lines of a text that say something, and a count of the rest, so nothing is cut mid-line. */
function Excerpt({ text, lines }: { text: string; lines: number }) {
  const all = text.trimEnd().split('\n');
  let end = 0;
  for (let filled = 0; end < all.length && filled < lines; end++) if (all[end]?.trim()) filled++;
  const more = all.length - end;
  return (
    <div className="code excerpt">
      <pre>{all.slice(0, end).join('\n')}</pre>
      {more > 0 && (
        <p className="excerpt-more">
          + {more} more {more === 1 ? 'line' : 'lines'}
        </p>
      )}
    </div>
  );
}

/** The person's own copy: the two files, and blocks shaped for moving it into another app. */
export function YourCopy({ kept, read }: { kept: readonly KeptFact[]; read: number }) {
  const [limit, setLimit] = useState<number>(CHATGPT_LIMITS.free);
  const merged = useMemo(() => mergeFacts(kept), [kept]);
  const copy = useMemo(() => buildCopy(kept), [kept]);
  const blocks = useMemo(() => pasteBlocks(merged, limit), [merged, limit]);
  const repeats = kept.length - merged.length;
  const sensitive = merged.filter((fact) => fact.sensitive.length).length;
  const empty = merged.length === 0;

  return (
    <>
      <div className="copy-top">
        <div className="copy-count">
          <p className="label">Kept</p>
          <p className="copy-n">
            <b data-testid="kept">{merged.length}</b> <span>of {read} facts</span>
          </p>
          {sensitive > 0 && (
            <p className="copy-flag">
              <span className="dot" />
              {sensitive === 1
                ? '1 sensitive fact is in it. Uncheck it in step 3 to leave it out.'
                : `${sensitive} sensitive facts are in it. Uncheck them in step 3 to leave them out.`}
            </p>
          )}
          <p className="hint">
            {repeats > 0 && 'Facts that more than one app keeps are listed once. '}
            Uncheck anything in step 3 you don't want in it. Both files are made in this tab and saved
            straight to your device.
          </p>
          <div className="actions">
            <DownloadButton
              name={`${copy.name}.md`}
              type="text/markdown"
              text={copy.markdown}
              label="Download .md"
              className="btn btn-accent"
              disabled={empty}
            />
            <DownloadButton
              name={`${copy.name}.json`}
              type="application/json"
              text={copy.json}
              label="Download .json"
              className="btn btn-ghost"
              disabled={empty}
            />
          </div>
        </div>
        <figure className="copy-file">
          <figcaption className="label">{copy.name}.md</figcaption>
          <Excerpt text={copy.markdown} lines={6} />
        </figure>
      </div>

      <div className="blocks-head">
        <h3 className="h3">Move it into another app</h3>
        <label className="plan">
          <span className="label">Your ChatGPT plan</span>
          <select className="select" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
            <option value={CHATGPT_LIMITS.free}>Free or Go · 1,500 characters</option>
            <option value={CHATGPT_LIMITS.paid}>Paid plans · 5,000 characters</option>
          </select>
        </label>
      </div>
      <div className="blocks">
        {blocks.map((block) => (
          <article key={block.target} className="block">
            <h4 className="h3">{block.title}</h4>
            <ol className="steps">
              {block.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <Excerpt text={block.text} lines={9} />
            <p className="block-fit">
              {block.omitted
                ? `${block.included} of ${block.included + block.omitted} facts fit in ${block.limit?.toLocaleString('en-US')} characters.`
                : `All ${block.included} facts included.`}
            </p>
            <p className="block-note">{block.note}</p>
            <CopyButton text={block.text} label={`Copy for ${block.title}`} className="btn btn-ghost" />
          </article>
        ))}
      </div>
      <p className="fine">
        Steps and limits checked against each app's help pages on {day(PASTE_STEPS_CHECKED)}.
      </p>
    </>
  );
}
