import { Fragment, useRef, useState } from 'react';
import { External } from './feed';
import {
  ago,
  type Cell,
  cellOf,
  chip,
  clock,
  DOCUMENTS,
  day,
  FIX_FOR,
  FIXES,
  host,
  isStale,
  type Question,
  WATCH,
  type WatchApp,
} from './model';

const LEGEND: [string, string, string][] = [
  ['yes', 'Yes', 'it says so'],
  ['some', 'May, some', 'only sometimes, or “may”'],
  ['no', 'No', 'it says it doesn’t'],
  ['info', '18 months', 'what it says, in short'],
  ['missing', 'Not stated', 'nowhere in what we watch'],
  ['changed', 'Changed', 'the quoted words are gone'],
];

// "Vibe (formerly Le Chat)" -> ["Vibe", "formerly Le Chat"]
const split = (name: string): [string, string | null] => {
  const match = /^(.*?) \((.+)\)$/.exec(name);
  return match ? [match[1], match[2]] : [name, null];
};

function Tile({ cell, small = false }: { cell: Cell; small?: boolean }) {
  const { text, tone } = chip(cell);
  return <span className={`tile t-${tone}${small ? ' tile-sm' : ''}`}>{text}</span>;
}

function status(cell: Cell, now: number): string {
  if (cell.status === 'changed')
    return `No longer in the current version. The words changed on ${day(cell.changedAt ?? '')}.`;
  if (cell.state === 'unreachable')
    return `Open Terms Archive could not read this page at its last check${cell.since ? `, failing since ${day(cell.since)}` : ''}.`;
  if (cell.state === 'unchecked')
    return `This page is no longer checked${cell.since ? ` (since ${day(cell.since)})` : ''}. It may be out of date.`;
  if (isStale(WATCH.checkedAt, now))
    return `Still there at the last check, ${ago(WATCH.checkedAt, now)}. That check is over 48 hours old, so this may be out of date.`;
  return `Still there at the last check, ${ago(WATCH.checkedAt, now)}.`;
}

function Detail({
  app,
  question,
  cell,
  now,
}: {
  app: WatchApp;
  question: Question;
  cell: Cell;
  now: number;
}) {
  const fix = FIXES.apps.find((entry) => entry.id === app.id)?.fixes[FIX_FOR[question.id] ?? ''];
  return (
    <div className={`detail detail-${cell.status}`} data-testid="detail">
      <div className="detail-main">
        <p className="detail-q">
          <span>{app.name}</span>
          <span>{question.text}</span>
        </p>
        <p className="detail-label">
          <Tile cell={cell} />
          <span>{cell.label}</span>
        </p>
        {cell.quote ? (
          <blockquote className="quote" cite={cell.vendorUrl}>
            <p>{cell.quote}</p>
          </blockquote>
        ) : (
          <p className="detail-none">
            We found no answer to this in the documents we watch for {app.name}:{' '}
            {(DOCUMENTS[app.id] ?? []).join(', ')}.
          </p>
        )}
      </div>
      {cell.quote && cell.otaFetchedAt && (
        <dl className="detail-meta">
          <div>
            <dt>From</dt>
            <dd>{cell.document}</dd>
          </div>
          <div>
            <dt>Read</dt>
            <dd>
              In the version recorded {day(cell.otaFetchedAt)}, {clock(cell.otaFetchedAt)}
            </dd>
          </div>
          <div>
            <dt>Now</dt>
            <dd className={cell.status === 'changed' ? 'warn' : undefined}>
              {status(cell, now)}
              {cell.changeUrl && (
                <>
                  {' '}
                  <External href={cell.changeUrl}>See the change</External>
                </>
              )}
            </dd>
          </div>
          <div className="detail-links">
            <dt className="sr-only">Sources</dt>
            <dd>
              <External href={cell.vendorLink ?? cell.vendorUrl ?? ''}>
                {host(cell.vendorUrl ?? '')}, at the quote
              </External>
              <External href={cell.otaVersionUrl ?? ''}>Archived copy</External>
            </dd>
          </div>
          {fix?.path && (
            <div className="detail-fix">
              <dt>Change it</dt>
              <dd>
                <span className="path">{fix.path.join(' › ')}</span> <a href="#fix">Steps below</a>
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

export function Matrix({ now }: { now: number }) {
  const cards = useRef<HTMLDivElement>(null);
  // A mouse can't swipe: the arrows move the strip one card at a time.
  const step = (direction: 1 | -1) => {
    const strip = cards.current;
    const card = strip?.querySelector<HTMLElement>('.card');
    if (!strip || !card) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollBy({ left: direction * (card.offsetWidth + 12), behavior: smooth ? 'smooth' : 'auto' });
  };
  const [pick, setPick] = useState<{ app: string; question: string } | null>({
    app: WATCH.apps[0].id,
    question: WATCH.questions[0].id,
  });
  const choose = (app: string, question: string) =>
    setPick((open) => (open?.app === app && open.question === question ? null : { app, question }));

  return (
    <>
      <ul className="legend" aria-label="What the answers mean">
        {LEGEND.map(([tone, text, meaning]) => (
          <li key={tone}>
            <span className={`tile tile-sm t-${tone}`}>{text}</span>
            <span>{meaning}</span>
          </li>
        ))}
      </ul>

      <table className="matrix" data-testid="matrix">
        <caption className="sr-only">
          What each app says, by question. Select an answer to read the quote it comes from.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="matrix-corner">
              <span className="mono">
                {WATCH.apps.length} apps × {WATCH.questions.length} questions
              </span>
            </th>
            {WATCH.apps.map((app) => {
              const [name, sub] = split(app.name);
              return (
                <th scope="col" key={app.id} data-testid="matrix-app">
                  <span className="matrix-app">{name}</span>
                  {sub && <span className="matrix-sub">{sub}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {WATCH.questions.map((question) => {
            const app =
              pick?.question === question.id ? WATCH.apps.find((a) => a.id === pick.app) : undefined;
            const open = app && cellOf(app, question.id);
            return (
              <Fragment key={question.id}>
                <tr className={open ? 'row-open' : undefined}>
                  <th scope="row">{question.text}</th>
                  {WATCH.apps.map((each) => {
                    const cell = cellOf(each, question.id);
                    if (!cell) return <td key={each.id} />;
                    const selected = pick?.app === each.id && pick.question === question.id;
                    return (
                      <td key={each.id}>
                        <button
                          type="button"
                          className={selected ? 'cell is-open' : 'cell'}
                          aria-expanded={selected}
                          aria-controls={`quote-${question.id}`}
                          aria-label={`${each.name}, ${question.text}: ${chip(cell).text}. ${cell.label}`}
                          onClick={() => choose(each.id, question.id)}
                        >
                          <Tile cell={cell} />
                        </button>
                      </td>
                    );
                  })}
                </tr>
                {app && open && (
                  <tr className="row-detail" id={`quote-${question.id}`}>
                    <td colSpan={WATCH.apps.length + 1}>
                      <Detail app={app} question={question} cell={open} now={now} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      <div className="cards-bar">
        <p className="cards-hint muted">
          <span className="hint-touch">Swipe through all 10 apps. Tap an answer for its quote.</span>
          <span className="hint-mouse">All 10 apps, side by side. Click an answer for its quote.</span>
        </p>
        <div className="cards-nav">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Previous app"
            onClick={() => step(-1)}
          >
            ←
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Next app"
            onClick={() => step(1)}
          >
            →
          </button>
        </div>
      </div>
      <div className="cards" data-testid="matrix-cards" ref={cards}>
        {WATCH.apps.map((app, index) => {
          const [name, sub] = split(app.name);
          return (
            <article className="card" key={app.id} data-testid="matrix-card">
              <header className="card-head">
                <h3 className="h3">{name}</h3>
                {sub && <span className="matrix-sub">{sub}</span>}
                <span className="card-n mono">
                  {index + 1}/{WATCH.apps.length}
                </span>
              </header>
              {WATCH.questions.map((question) => {
                const cell = cellOf(app, question.id);
                if (!cell) return null;
                return (
                  <details className="qa" key={question.id}>
                    <summary>
                      <span>{question.text}</span>
                      <Tile cell={cell} small />
                    </summary>
                    <Detail app={app} question={question} cell={cell} now={now} />
                  </details>
                );
              })}
            </article>
          );
        })}
      </div>
    </>
  );
}
