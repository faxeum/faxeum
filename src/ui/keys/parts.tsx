import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Finding } from '../../engine';

// Keeps spellcheck services and writing extensions away from what is pasted.
export const PRIVATE_FIELD = {
  spellCheck: false,
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  'data-gramm': 'false',
  'data-gramm_editor': 'false',
  'data-enable-grammarly': 'false',
} as const;

/** Brings a section into view and moves focus to it, without the glide for people who asked for less motion. */
export function reveal(element: HTMLElement | null) {
  if (!element) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
}

// How many more rows each "Show" adds. A pasted list can hold thousands of addresses or keys, and one address can
// sit in thousands of chats: drawing 10,000 rows at once froze the tab for 3 seconds.
export const MORE = 100;

/**
 * A long list drawn in steps. show() adds the next step and moves the keyboard to its first row (its checkbox,
 * or the row itself), never back to the top when the button goes.
 */
export function useSteps<List extends HTMLElement>(total: number, first: number, noun: string) {
  const [limit, setLimit] = useState(first);
  const list = useRef<List>(null);
  const show = () => {
    flushSync(() => setLimit(limit + MORE));
    const row = list.current?.children[limit] as HTMLElement | undefined;
    (row?.querySelector('input') ?? row)?.focus();
  };
  const rest = Math.max(0, total - limit);
  const label =
    rest > MORE ? `Show ${MORE} more ${noun}` : `Show all ${total.toLocaleString('en-US')} ${noun}`;
  return { limit, list, show, label, rest };
}

export const hostOf = (url: string) => new URL(url).host.replace(/^www\./, '');

export function Arrow() {
  return (
    <svg className="arrow" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 9 9 3M4 3h5v5" />
    </svg>
  );
}

type CopyState = 'idle' | 'done' | 'failed';

/** Copies text and says so. All three labels share one cell, so the button never changes width. */
export function CopyButton({ text, label, className }: { text: string; label: string; className: string }) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const settle = (next: CopyState) => {
    setState(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2200);
  };
  const copy = () => {
    if (!navigator.clipboard) return settle('failed');
    navigator.clipboard.writeText(text).then(
      () => settle('done'),
      () => settle('failed'),
    );
  };

  return (
    <button type="button" className={`${className} copy`} data-state={state} onClick={copy}>
      <span className="copy-idle">{label}</span>
      <span className="copy-done" aria-hidden="true">
        Copied
      </span>
      <span className="copy-failed" aria-hidden="true">
        Select and copy
      </span>
      <span className="sr-only" role="status">
        {state === 'done'
          ? 'Copied'
          : state === 'failed'
            ? 'Could not copy. Select the text and copy it.'
            : ''}
      </span>
    </button>
  );
}

export const CONFIDENCE_CHIP = { high: 'chip chip-c', medium: 'chip chip-warn', low: 'chip' } as const;
const MAX_LINES = 8;

/** One secret, masked, with where it sits and what to do about it. Never holds the secret itself. */
export function FindingCard({ finding, source }: { finding: Finding; source?: string }) {
  const lines = finding.positions.map((position) => position.line);
  const shown = lines.slice(0, MAX_LINES).join(', ');
  const more = lines.length > MAX_LINES ? ` and ${lines.length - MAX_LINES} more` : '';
  return (
    // focusable from script only: "Show more" moves the keyboard here
    <article className="finding" data-testid="finding" data-type={finding.type} tabIndex={-1}>
      <div className="finding-what">
        <p className="finding-meta">
          <span className={CONFIDENCE_CHIP[finding.confidence]}>{finding.confidence} confidence</span>
          <span className="chip">
            {lines.length > 1 ? 'Lines' : 'Line'} {shown}
            {more}
          </span>
          {source && <span className="finding-source">{source}</span>}
        </p>
        <h3 className="h3">{finding.label}</h3>
        <code className="finding-preview" data-testid="finding-preview">
          {finding.preview}
        </code>
        {finding.note && <p className="finding-note">{finding.note}</p>}
        {finding.fix.url && (
          <a
            className="btn btn-sm btn-ghost"
            href={finding.fix.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Revoke it at {hostOf(finding.fix.url)}
            <Arrow />
          </a>
        )}
      </div>
      <div className="finding-fix">
        <h4 className="label">What to do</h4>
        <ol className="steps">
          {finding.fix.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </article>
  );
}
