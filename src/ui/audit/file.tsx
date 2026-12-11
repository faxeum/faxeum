import { useEffect, useRef, useState } from 'react';
import {
  APPS,
  type AppId,
  type AuditFact,
  appName,
  roasts,
  type ScanResult,
  type Sensitive,
  TOPICS,
  type Topic,
} from '../../engine';
import { FindingCard, MORE, useSteps } from '../keys/parts';

/** A number that counts up from 0 the first time it shows (600 ms, easing out); later changes show at once. */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    counted.current = true;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / 600);
      setShown(Math.round(value * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown}</>;
}

export interface FileFact extends AuditFact {
  /** Unique on the page, even when an answer repeats a line. */
  uid: string;
}

/** The latest reading of one app's answer. */
export interface Run {
  key: number;
  app: AppId;
  result: ScanResult;
  facts: FileFact[];
}

export const TOPIC_TITLES: Record<Topic, string> = {
  identity: 'Identity',
  health: 'Health',
  money: 'Money',
  people: 'People',
  places: 'Places',
  work: 'Work',
  beliefs: 'Beliefs',
  crypto: 'Crypto',
  habits: 'Habits',
  other: 'Other',
};

export const SENSITIVE_TITLES: Record<Sensitive, string> = {
  health: 'health',
  religion: 'religion',
  politics: 'politics',
  sexuality: 'sexuality',
  ethnicity: 'ethnicity',
  union: 'union membership',
  biometrics: 'biometrics',
  criminal: 'criminal record',
};

const topicOf = (fact: AuditFact): Topic => fact.topics[0] ?? 'other';

function tally(facts: readonly AuditFact[]): string[] {
  const sensitive = facts.filter((fact) => fact.sensitive.length).length;
  const inferred = facts.filter((fact) => fact.provenance === 'inferred').length;
  return [sensitive ? `${sensitive} sensitive` : 'Nothing sensitive', inferred ? `${inferred} inferred` : ''];
}

function Sub({ lines }: { lines: readonly string[] }) {
  return (
    <span className="score-sub">
      {lines.filter(Boolean).map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

function Ticks({ facts }: { facts: readonly FileFact[] }) {
  return (
    <span className="ticks" aria-hidden="true">
      {facts.map((fact) => (
        <i
          key={fact.uid}
          className={fact.sensitive.length ? 'tick-s' : fact.provenance === 'inferred' ? 'tick-i' : undefined}
        />
      ))}
    </span>
  );
}

/** A big number per app and the total. An app not read yet offers a way back to its prompt. */
export function Scoreboard({ runs, onAsk }: { runs: readonly Run[]; onAsk: (app: AppId) => void }) {
  const all = runs.flatMap((run) => run.facts);
  return (
    <div className="score">
      {APPS.map(({ id, name }) => {
        const run = runs.find((candidate) => candidate.app === id);
        return (
          <div key={id} className={run ? 'score-cell' : 'score-cell score-open'}>
            <span className="label">{name}</span>
            {run ? (
              <>
                <b className="score-n" data-testid="score">
                  <CountUp value={run.facts.length} />
                </b>
                <Ticks facts={run.facts} />
                <Sub lines={tally(run.facts)} />
              </>
            ) : (
              <>
                <b className="score-n">—</b>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => onAsk(id)}>
                  Ask {name}
                </button>
              </>
            )}
          </div>
        );
      })}
      <div className={runs.length ? 'score-cell score-total' : 'score-cell score-total score-open'}>
        <span className="label">Total</span>
        <b className="score-n" data-testid="score-total">
          {runs.length ? <CountUp value={all.length} /> : '—'}
        </b>
        {runs.length > 0 && <Ticks facts={all} />}
        <Sub
          lines={
            runs.length
              ? [...tally(all), `${runs.length} of ${APPS.length} apps read`]
              : [`0 of ${APPS.length} apps read`]
          }
        />
      </div>
    </div>
  );
}

function Legend() {
  return (
    <ul className="legend" aria-label="How to read the file">
      <li>
        <span className="chip">Saved</span> you told it
      </li>
      <li>
        <span className="chip chip-dash">Inferred</span> it worked it out
      </li>
      <li>
        <span className="chip">2025-01-09</span> when it learned it
      </li>
      <li>
        <span className="chip chip-c">Sensitive</span> a kind of data the law protects
      </li>
      <li>
        <span className="chip chip-warn">Exact address</span> street level
      </li>
      <li>
        <span className="legend-check" /> in your copy
      </li>
    </ul>
  );
}

function Fact({ fact, kept, toggle }: { fact: FileFact; kept: boolean; toggle: (uid: string) => void }) {
  const street = fact.location === 'street';
  const tagged = fact.provenance || fact.date || fact.sensitive.length || street;
  return (
    <li className={kept ? 'fact' : 'fact fact-out'} data-testid="fact">
      <label>
        <input type="checkbox" className="check" checked={kept} onChange={() => toggle(fact.uid)} />
        <span>{fact.text}</span>
      </label>
      {tagged && (
        <span className="fact-tags">
          {fact.provenance && (
            <span className={fact.provenance === 'inferred' ? 'chip chip-dash' : 'chip'}>
              {fact.provenance}
            </span>
          )}
          {fact.date && <span className="chip">{fact.date}</span>}
          {fact.sensitive.map((flag) => (
            <span key={flag} className="chip chip-c">
              Sensitive: {SENSITIVE_TITLES[flag]}
            </span>
          ))}
          {street && <span className="chip chip-warn">Exact address</span>}
        </span>
      )}
    </li>
  );
}

function Column({
  run,
  line,
  topics,
  dropped,
  toggle,
}: {
  run: Run;
  line: string;
  topics: readonly Topic[];
  dropped: ReadonlySet<string>;
  toggle: (uid: string) => void;
}) {
  const name = appName(run.app);
  const cut = line.indexOf('. ') + 1;
  const { total } = run.result;
  return (
    <article className="file-col" data-testid="result" data-mode={run.app} aria-label={`What ${name} keeps`}>
      <header className="file-head">
        <h3 className="h3">
          {name} <span className="file-n">{run.facts.length}</span>
        </h3>
        <p className="roast" data-testid="roast">
          <b>{line.slice(0, cut)}</b>
          {line.slice(cut)}
        </p>
        {total !== null && total > run.facts.length && (
          <p className="file-warn">
            The answer says {total} facts; {run.facts.length} could be read. Ask {name} to finish its answer.
          </p>
        )}
      </header>
      {topics.map((topic) => {
        const facts = run.facts.filter((fact) => topicOf(fact) === topic);
        if (!facts.length)
          return (
            <div key={topic} className="file-cell file-none" aria-hidden="true">
              —
            </div>
          );
        return (
          <section key={topic} className="file-cell">
            <h4 className="file-cell-title">
              {TOPIC_TITLES[topic]} <b>{facts.length}</b>
              {facts.some((fact) => fact.sensitive.length) && <span className="dot" />}
            </h4>
            <ul>
              {facts.map((fact) => (
                <Fact key={fact.uid} fact={fact} kept={!dropped.has(fact.uid)} toggle={toggle} />
              ))}
            </ul>
          </section>
        );
      })}
    </article>
  );
}

/**
 * The file, one column per app and one row per topic, so the same topic lines up across apps.
 * Narrow screens drop the grid and stack the apps.
 */
export function AuditFile({
  runs,
  dropped,
  toggle,
}: {
  runs: readonly Run[];
  dropped: ReadonlySet<string>;
  toggle: (uid: string) => void;
}) {
  const topics = TOPICS.filter((topic) =>
    runs.some((run) => run.facts.some((fact) => topicOf(fact) === topic)),
  );
  const found = runs.flatMap((run) => run.result.findings.map((finding) => ({ run, finding })));
  // A hundred cards at a time, as on /keys/: a pasted answer can hold thousands of phrases.
  const steps = useSteps<HTMLDivElement>(found.length, MORE, 'keys');
  const lines = roasts(runs.map((run) => ({ name: appName(run.app), facts: run.facts })));
  return (
    <>
      {found.length > 0 && (
        <div className="file-keys">
          <p className="file-keys-head">
            <span className="dot" />
            {found.length === 1 ? 'A key was' : `${found.length} keys were`} inside these answers. They are
            masked here and in your copy. Revoke them anyway: the app still holds them.
          </p>
          <div ref={steps.list}>
            {found.slice(0, steps.limit).map(({ run, finding }) => (
              <FindingCard
                key={`${run.key}:${finding.type}:${finding.positions[0]?.start}`}
                finding={finding}
                source={`In ${appName(run.app)}'s answer`}
              />
            ))}
          </div>
          {steps.rest > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-ghost found-more"
              data-testid="audit-more"
              onClick={steps.show}
            >
              {steps.label}
            </button>
          )}
        </div>
      )}
      <Legend />
      <div className="file">
        <div className="file-labels" aria-hidden="true">
          <div className="file-corner label">Topic</div>
          {topics.map((topic) => {
            const facts = runs.flatMap((run) => run.facts.filter((fact) => topicOf(fact) === topic));
            return (
              <div key={topic} className="file-label">
                <span className="label">{TOPIC_TITLES[topic]}</span>
                <b>{facts.length}</b>
                {facts.some((fact) => fact.sensitive.length) && <span className="dot" />}
              </div>
            );
          })}
        </div>
        {runs.map((run, i) => (
          <Column
            key={run.key}
            run={run}
            line={lines[i] ?? ''}
            topics={topics}
            dropped={dropped}
            toggle={toggle}
          />
        ))}
      </div>
    </>
  );
}
