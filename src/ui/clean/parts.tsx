import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

// Shared by the clean paste and the hidden text check. Their styles live in ./out.css.

export const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
// Characters as people count them: an emoji or a tag character is one, not the two UTF-16 units it takes.
export const chars = (text: string) => (text ? count([...text].length, 'character') : 'Empty');

/**
 * The result no longer matches what is in the box: says so, with the button that does it again. Without `onAgain`
 * (an empty box, say) it only says so: a button with nothing to do would be a dead end.
 */
export function Changed({ what, again, onAgain }: { what: string; again?: string; onAgain?: () => void }) {
  return (
    <p className="changed" role="status">
      <span className="dot" />
      <span>{what}</span>
      {onAgain && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onAgain}>
          {again}
        </button>
      )}
    </p>
  );
}

/**
 * A result text in its box. Each new `run` passes the canary scan line over it, and each <mark> in it learns its
 * height in the box (`--at`, 0 to 1), so it can be printed as the line reaches it.
 */
export function ScanBox({
  run,
  stale = false,
  testId,
  children,
}: {
  run: number;
  stale?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const textRef = useRef<HTMLPreElement>(null);
  const [scanned, setScanned] = useState(0);

  useLayoutEffect(() => {
    const box = textRef.current;
    if (!box || run === 0) return;
    const height = box.clientHeight || 1;
    // Every height first, then every write, so the layout is read once.
    const marks = [...box.querySelectorAll<HTMLElement>('mark')];
    const at = marks.map((mark) => Math.min(1, mark.offsetTop / height).toFixed(3));
    marks.forEach((mark, index) => {
      mark.style.setProperty('--at', at[index] ?? '0');
    });
  }, [run]);

  return (
    <div className="out" data-stale={stale || undefined}>
      <pre
        className="out-text"
        ref={textRef}
        key={run}
        data-testid={testId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a long text scrolls, and a keyboard must reach it
        tabIndex={0}
      >
        {children}
      </pre>
      {/* Its own key: sharing the text's would leave the old text behind when a new run starts mid-sweep. */}
      {run > scanned && (
        <span
          key={`scan-${run}`}
          className="out-scan"
          aria-hidden="true"
          onAnimationEnd={() => setScanned(run)}
        />
      )}
    </div>
  );
}
