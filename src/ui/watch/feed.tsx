import { LINKS } from '../shell';
import {
  appName,
  BY_APP,
  CHANGE_COUNT,
  clock,
  day,
  excerpt,
  isNotable,
  latest,
  NOTABLE_BY_DATE,
  notableDiff,
  position,
  type Seg,
  telling,
  WATCH,
  WINDOW,
} from './model';

const VERSIONS = WATCH.source.database;
const LATEST = latest(6);

function Part({ seg }: { seg: Seg }) {
  if (seg.op === 'cut') return <span className="cut">…</span>;
  if (seg.op === 'same') return seg.text;
  // Spaces stay outside the mark, so a struck word doesn't strike its neighbours' gap.
  const body = seg.text.trim();
  const start = seg.text.indexOf(body);
  const Mark = seg.op === 'removed' ? 'del' : 'ins';
  return (
    <>
      {seg.text.slice(0, start)}
      <Mark>{body}</Mark>
      {seg.text.slice(start + body.length)}
    </>
  );
}

/** Paragraphs of a word diff: struck red for removed, green for added. */
export function Diff({ paragraphs, className = '' }: { paragraphs: Seg[][]; className?: string }) {
  let offset = 0;
  return (
    <div className={`diff ${className}`}>
      {paragraphs.map((paragraph) => {
        const ops = new Set(paragraph.map((seg) => seg.op).filter((op) => op !== 'cut'));
        const kind = ops.size > 1 || ops.has('same') ? 'edit' : ops.has('removed') ? 'gone' : 'new';
        const key = offset;
        return (
          <p key={key} className={`d-${kind}`}>
            {paragraph.map((seg) => {
              const part = <Part key={offset} seg={seg} />;
              offset += seg.op === 'cut' ? 1 : seg.text.length + 1;
              return part;
            })}
          </p>
        );
      })}
    </div>
  );
}

export function External({
  href,
  children,
  className = '',
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <a className={`ext ${className}`} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

// Month starts inside the window, for the scale under the strips.
const MONTHS: { label: string; at: number }[] = [];
for (const d = new Date(WINDOW.from); d < new Date(WINDOW.to); d.setUTCMonth(d.getUTCMonth() + 1, 1)) {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
  if (position(first) < 0.85) MONTHS.push({ label: day(first).split(' ')[1], at: position(first) });
}

function Activity() {
  return (
    <div className="activity" data-testid="activity">
      <div className="activity-row activity-axis" aria-hidden="true">
        <span className="activity-scale">
          <span className="activity-edge">{day(WINDOW.from).replace(/ \d{4}$/, '')}</span>
          {MONTHS.map((month) => (
            <span key={month.label} className="activity-month" style={{ left: `${month.at * 100}%` }}>
              {month.label}
            </span>
          ))}
          <span className="activity-edge activity-end">{day(WINDOW.to).replace(/ \d{4}$/, '')}</span>
        </span>
      </div>
      <ul>
        {BY_APP.map(({ app, changes, history, newest }) => {
          const notable = changes.filter((change) => isNotable(change.commit)).length;
          return (
            <li key={app.id} className="activity-row">
              <span className="activity-name">{app.name.replace(/ \(.+\)$/, '')}</span>
              <span className="activity-count mono">{changes.length}</span>
              <svg className="activity-strip" viewBox="0 0 1000 24" preserveAspectRatio="none">
                <title>{`${app.name}: ${changes.length} changes${notable ? `, ${notable} worth knowing` : ''}`}</title>
                <line className="activity-base" x1="0" x2="1000" y1="23.5" y2="23.5" />
                {MONTHS.map((month) => (
                  <line
                    key={month.label}
                    className="activity-grid"
                    x1={month.at * 1000}
                    x2={month.at * 1000}
                    y1="0"
                    y2="24"
                  />
                ))}
                {changes.map((change) => (
                  <rect
                    key={change.commit}
                    className={isNotable(change.commit) ? 'activity-hit' : 'activity-tick'}
                    x={Math.min(996, position(change.otaFetchedAt) * 1000)}
                    y={isNotable(change.commit) ? 0 : 8}
                    width="4"
                    height={isNotable(change.commit) ? 24 : 16}
                  />
                ))}
              </svg>
              <span className="activity-meta">
                {changes.length ? (
                  <External href={history}>Last {day(changes[0].otaFetchedAt)}</External>
                ) : (
                  <span className="muted">{newest ? `Unchanged since ${day(newest)}` : 'No edits'}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="activity-note muted">
        <b className="tick" />
        One recorded change
        <b />
        One of the ten below
      </p>
    </div>
  );
}

function Entry({
  date,
  app,
  document,
  url,
  title,
  note,
  paragraphs,
  more,
  flagged,
}: {
  date: string;
  app: string;
  document: string;
  url: string;
  title?: string;
  note?: string;
  paragraphs: Seg[][];
  more?: number;
  flagged?: boolean;
}) {
  return (
    <li className={flagged ? 'entry entry-flag' : 'entry'} data-testid={flagged ? 'notable' : 'change'}>
      <time className="entry-date" dateTime={date}>
        <b>{day(date).replace(/ \d{4}$/, '')}</b>
        <span>{date.slice(0, 4)}</span>
      </time>
      <div className="entry-body">
        <p className="entry-meta">
          <span className="entry-app">{appName(app)}</span>
          <span>{document}</span>
          <span className="muted">{clock(date)}</span>
        </p>
        {title && <h3 className="h3 entry-title">{title}</h3>}
        {note && <p className="entry-note">{note}</p>}
        <Diff paragraphs={paragraphs} className={flagged ? '' : 'diff-clamp'} />
      </div>
      <p className="entry-links">
        <External href={url}>See the change</External>
        {more ? (
          <span className="muted">
            {more} more changed paragraph{more === 1 ? '' : 's'}
          </span>
        ) : null}
      </p>
    </li>
  );
}

export function Changes() {
  return (
    <section className="section changes" id="changes" aria-labelledby="changes-title">
      <header className="watch-head">
        <div>
          <p className="kicker">What changed</p>
          <h2 className="h2" id="changes-title">
            {CHANGE_COUNT} edits in 90 days. <em>Ten</em> worth knowing.
          </h2>
        </div>
        <p className="lede">
          Open Terms Archive recorded {CHANGE_COUNT} changes to these apps' documents between{' '}
          {day(WINDOW.from)} and {day(WINDOW.to)}. Most are dates, menus and cookie lists. These ten change
          what happens to your chats. The quotes are word for word; the headlines are ours.
        </p>
      </header>

      <Activity />

      <ol className="feed">
        {NOTABLE_BY_DATE.map((item) => (
          <Entry
            key={item.commit}
            flagged
            date={item.date}
            app={item.app}
            document={item.document}
            url={`${VERSIONS}/commit/${item.commit}`}
            title={item.headline}
            note={item.note}
            paragraphs={notableDiff(item)}
          />
        ))}
      </ol>

      <div className="feed-latest">
        <h3 className="h3">The latest edits to the documents quoted above</h3>
        <p className="muted">
          Newest first, one per app a day, leaving out date stamps and the ten above. Shortened where long.
        </p>
        <ol className="feed feed-compact">
          {LATEST.map((change) => (
            <Entry
              key={change.commit}
              date={change.otaFetchedAt}
              app={change.app}
              document={change.document}
              url={change.url}
              paragraphs={excerpt(change)}
              more={telling(change).length - excerpt(change).length + change.moreParagraphs}
            />
          ))}
        </ol>
        <p className="feed-all">
          <External href={`${VERSIONS}/commits/main`}>Every change, on Open Terms Archive</External>
          <span className="muted">
            Recorded by <External href={LINKS.ota}>Open Terms Archive</External>, rebuilt here every day.
          </span>
        </p>
      </div>
    </section>
  );
}
