import { useEffect, useRef, useState } from 'react';
import { appName } from '../../engine/audit/prompts';
import type { CopyFact } from '../../engine/copy/index';
import {
  type AppChanges,
  type Comparison,
  comparisonFile,
  flagsOf,
  type Pair,
  sensitiveTitle,
  topicTitle,
  wordMarks,
} from '../../engine/since/compare';
import { day } from '../watch/time';

// A no-break space keeps a number on the same line as its noun.
export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const list = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
// And a date on one line: never "8 Dec" at the end of one line and "2026" on the next.
export const date = (iso: string) => day(iso).replace(/ /g, '\u00a0');

/** Saves text through a temporary link. Safari reads the file after the click returns, so the URL outlives it. */
function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
}

/** The download, then "Saved" for a moment, said aloud too, as the audit's buttons do: a phone's notice is easy to miss. */
function Download({ comparison }: { comparison: Comparison }) {
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const download = () => {
    const file = comparisonFile(comparison);
    save(file.name, file.markdown);
    setSaved(file.name);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaved(null), 2200);
  };
  return (
    <button
      type="button"
      className="btn btn-accent copy"
      data-state={saved ? 'done' : 'idle'}
      data-testid="download"
      onClick={download}
    >
      <span className="copy-idle">Download the comparison</span>
      <span className="copy-done" aria-hidden="true">
        Saved
      </span>
      <span className="sr-only" role="status">
        {saved ? `${saved} saved to your device` : ''}
      </span>
    </button>
  );
}

function Tags({ fact }: { fact: CopyFact }) {
  return (
    <span className="fact-tags">
      <span className="chip">{topicTitle(fact.topics[0] ?? 'other')}</span>
      {fact.provenance && (
        <span className={fact.provenance === 'inferred' ? 'chip chip-dash' : 'chip'}>{fact.provenance}</span>
      )}
      {fact.date && <span className="chip">{fact.date}</span>}
      {fact.sensitive.map((flag) => (
        <span key={flag} className="chip chip-c">
          Sensitive: {sensitiveTitle(flag)}
        </span>
      ))}
      {fact.location === 'street' && <span className="chip chip-warn">Exact address</span>}
    </span>
  );
}

function Facts({ kind, facts }: { kind: 'added' | 'gone'; facts: readonly CopyFact[] }) {
  return (
    <section className="since-list" data-kind={kind}>
      <h4 className="label">
        {kind === 'added' ? 'Added' : 'Gone'} <b>{facts.length}</b>
      </h4>
      {facts.length ? (
        <ul>
          {facts.map((fact) => (
            <li key={fact.text} className="since-fact" data-testid={kind}>
              <span className="since-text">{fact.text}</span>
              <Tags fact={fact} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="since-none">{kind === 'added' ? 'Nothing added.' : 'Nothing gone.'}</p>
      )}
    </section>
  );
}

/** One version of a reworded fact, its different words marked as removed or inserted. */
function Marked({ text, other, as: Mark }: { text: string; other: string; as: 'del' | 'ins' }) {
  return (
    <span className="since-text">
      {wordMarks(text, other).map((part, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, in order, never reordered
        part.marked ? <Mark key={i}>{part.text}</Mark> : <span key={i}>{part.text}</span>,
      )}
    </span>
  );
}

function Changed({ pairs }: { pairs: readonly Pair[] }) {
  return (
    <section className="since-list" data-kind="changed">
      <h4 className="label">
        Changed <b>{pairs.length}</b>
      </h4>
      {pairs.length ? (
        <ul>
          {pairs.map(({ was, now }) => (
            <li key={now.text} className="since-pair" data-testid="changed">
              <p>
                <span className="since-tag">Was</span>
                <Marked text={was.text} other={now.text} as="del" />
              </p>
              <p>
                <span className="since-tag">Now</span>
                <Marked text={now.text} other={was.text} as="ins" />
              </p>
              <Tags fact={now} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="since-none">Nothing reworded.</p>
      )}
    </section>
  );
}

function AppColumn({ changes, reworded }: { changes: AppChanges; reworded: boolean }) {
  const name = appName(changes.app);
  return (
    <article
      className="since-app"
      data-testid="since-app"
      data-app={changes.app}
      aria-labelledby={`since-${changes.app}`}
    >
      <header className="since-app-head">
        <h3 className="h3" id={`since-${changes.app}`}>
          {name}
        </h3>
        <p className="since-app-n" data-testid="app-counts">
          <span className="n-new">+{changes.added.length} added</span>{' '}
          <span className="n-gone">{changes.gone.length} gone</span>{' '}
          {changes.changed.length > 0 && <span>{changes.changed.length} changed</span>}{' '}
          <span>{changes.kept} kept</span>
        </p>
      </header>
      <Facts kind="added" facts={changes.added} />
      <Facts kind="gone" facts={changes.gone} />
      {reworded && <Changed pairs={changes.changed} />}
    </article>
  );
}

/**
 * The comparison: the count, what it covers, by topic, then one column per app. Two copies from one day are
 * ordered by their file times, which copying can change, so they can be swapped back.
 */
export function Result({ comparison, onSwap }: { comparison: Comparison; onSwap: () => void }) {
  const { earlier, newer, apps } = comparison;
  const names = apps.map((app) => appName(app.app));
  const all = comparison.kept + comparison.changed;
  const moved = comparison.added + comparison.gone + comparison.changed > 0;
  const sameDay = earlier.created === newer.created;
  // One file chosen twice, or the .md and the .json of one run, look exactly like this.
  const twins = sameDay && !moved && !comparison.onlyEarlier.length && !comparison.onlyNewer.length;
  const span = twins
    ? `Both copies are from ${date(newer.created)} and hold the same ${count(all, 'fact')}. To see what changed since last time, drop a copy from an earlier day in place of one of them.`
    : sameDay
      ? `Both copies are from ${date(newer.created)}, so ${(newer.modified ?? 0) > (earlier.modified ?? 0) ? 'the one saved later' : 'the one in “Your new copy”'} counts as new.`
      : `Between ${date(earlier.created)} and ${date(newer.created)}, ${count(comparison.days, 'day')} apart.`;
  const covers =
    twins || !apps.length
      ? ''
      : moved
        ? `${list(names)} compared: ${count(comparison.kept, 'fact')} kept${comparison.changed ? `, ${comparison.changed} changed` : ''}.`
        : `${list(names)} compared. Nothing changed: ${all === 1 ? 'the one fact is' : `all ${count(all, 'fact')} are`} in both copies.`;
  const flags = flagsOf(comparison);
  const reworded = apps.some((app) => app.changed.length > 0);

  return (
    <div className="since-result" data-testid="result">
      {apps.length > 0 ? (
        <>
          <div className="since-sum">
            <p className="since-total" data-testid="since-total">
              <span>
                <b className="n-new">+{comparison.added}</b> added,
              </span>{' '}
              <span>
                <b className="n-gone">{comparison.gone}</b> gone{comparison.changed > 0 ? ',' : ''}
              </span>
              {comparison.changed > 0 && (
                <>
                  {' '}
                  <span>
                    <b>{comparison.changed}</b> changed
                  </span>
                </>
              )}
            </p>
            <Download comparison={comparison} />
          </div>
          <p className="since-span" data-testid="since-span">
            {covers ? `${span} ${covers}` : span}
          </p>
          {sameDay && !twins && (
            <button
              type="button"
              className="btn btn-sm btn-ghost since-swap"
              data-testid="swap"
              onClick={onSwap}
            >
              Swap the two copies
            </button>
          )}
          {flags.length > 0 && (
            <ul className="since-flags" data-testid="since-flags">
              {flags.map((flag) => (
                <li key={flag}>
                  <span className="dot" />
                  {flag}
                </li>
              ))}
            </ul>
          )}
          {comparison.topics.length > 0 && (
            <div className="since-topics">
              <h3 className="label">By topic</h3>
              <ul data-testid="since-topics">
                {comparison.topics.map((topic) => (
                  <li key={topic.topic}>
                    <span>{topicTitle(topic.topic)}</span>
                    {topic.added > 0 && (
                      <b className="n-new">
                        +{topic.added}
                        <span className="sr-only"> added</span>
                      </b>
                    )}
                    {topic.gone > 0 && (
                      <b className="n-gone">
                        −{topic.gone}
                        <span className="sr-only"> gone</span>
                      </b>
                    )}
                    {topic.changed > 0 && <b className="n-changed">{topic.changed} changed</b>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="since-apps" data-rows={reworded ? 4 : 3}>
            {apps.map((changes) => (
              <AppColumn key={changes.app} changes={changes} reworded={reworded} />
            ))}
          </div>
        </>
      ) : (
        <p className="empty" data-testid="since-total">
          <span className="dot" />
          No app is in both copies, so there's nothing to line up. Compare two copies made from the same apps.
        </p>
      )}
      {comparison.onlyEarlier.length + comparison.onlyNewer.length > 0 && (
        <ul className="since-skip" data-testid="not-compared">
          {comparison.onlyEarlier.map(({ app, facts }) => (
            <li key={app}>
              <span className="dot" />
              <span>
                <b>{appName(app)}</b> is only in your earlier copy, with {count(facts, 'fact')}, so it isn't
                compared. Either you didn't ask it this time, or it keeps nothing now.{' '}
                <a href="/audit/">Ask {appName(app)} again</a>
              </span>
            </li>
          ))}
          {comparison.onlyNewer.map(({ app, facts }) => (
            <li key={app}>
              <span className="dot" />
              <span>
                <b>{appName(app)}</b> is only in your new copy, with {count(facts, 'fact')}, so there's
                nothing earlier to compare it with.
              </span>
            </li>
          ))}
        </ul>
      )}
      <span className="sweep" aria-hidden="true">
        <span className="scan" />
      </span>
    </div>
  );
}
