import { useState } from 'react';
import { installMeter, primeAssets } from '../../engine';
import { mount } from '../shell';
import { Changes, Diff, External } from '../watch/feed';
import { Fixes } from '../watch/fixes';
import { Matrix } from '../watch/matrix';
import { ago, appName, CHANGE_COUNT, clock, day, isStale, LEAD, notableDiff, WATCH } from '../watch/model';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const ready = primeAssets(document);

const QUOTED = WATCH.apps.reduce(
  (n, app) => n + app.cells.filter((cell) => cell.status !== 'missing').length,
  0,
);

function Checked({ now }: { now: number }) {
  const at = WATCH.checkedAt;
  if (isStale(at, now))
    return (
      <p className="checked is-stale" data-testid="checked" role="status">
        <span className="dot" />
        <span>
          Last checked {ago(at, now)}, on {day(at)}. The check runs every day, so treat these answers as
          possibly out of date until it runs again.
        </span>
      </p>
    );
  return (
    <p className="checked" data-testid="checked">
      <span className="dot live" />
      <span>
        Checked {ago(at, now)}{' '}
        <span className="muted">
          <span className="sep">· </span>
          {day(at)}, {clock(at)}
        </span>
      </span>
    </p>
  );
}

function Lead() {
  const lead = LEAD.lead;
  return (
    <aside className="lead" aria-labelledby="lead-title" data-testid="lead">
      <p className="lead-top">
        <span className="kicker">The biggest change in 90 days</span>
        <time dateTime={LEAD.date}>{day(LEAD.date)}</time>
      </p>
      <h2 className="lead-title" id="lead-title">
        <span className="lead-says">{lead?.says ?? LEAD.headline}</span>
        {lead && (
          <span className="lead-figure">
            <del>{lead.from}</del>
            <ins>{lead.to}</ins>
          </span>
        )}
      </h2>
      <p className="lead-src">
        {appName(LEAD.app)} · {LEAD.document}
      </p>
      <Diff paragraphs={notableDiff(LEAD)} className="lead-diff" />
      <p className="lead-links">
        <External href={`${WATCH.source.database}/commit/${LEAD.commit}`}>See the change</External>
        <span className="muted">
          Recorded {day(LEAD.date)}, {clock(LEAD.date)}
        </span>
      </p>
    </aside>
  );
}

function Watch() {
  // One clock for the whole page, read when it opens: the build's date says nothing about today.
  const [now] = useState(() => Date.now());
  return (
    <main className="page watch">
      <header className="watch-top">
        <div className="watch-intro">
          <p className="kicker">Policy watch</p>
          <h1 className="h1">
            What {WATCH.apps.length} AI apps <em>say</em>.
          </h1>
          <p className="lede">
            Training, retention, human review, ads and more, quoted word for word from each app's own terms
            and checked every day.
          </p>
          <Checked now={now} />
          <dl className="stats">
            <div>
              <dt>AI apps</dt>
              <dd>{WATCH.apps.length}</dd>
            </div>
            <div>
              <dt>Questions</dt>
              <dd>{WATCH.questions.length}</dd>
            </div>
            <div>
              <dt>Answers quoted</dt>
              <dd>{QUOTED}</dd>
            </div>
            <div>
              <dt>Edits, 90 days</dt>
              <dd>{CHANGE_COUNT}</dd>
            </div>
          </dl>
        </div>
        <Lead />
      </header>

      <section className="section answers" id="answers" aria-labelledby="answers-title">
        <header className="watch-head">
          <div>
            <p className="kicker">The answers</p>
            <h2 className="h2" id="answers-title">
              Ten apps, twelve <em>questions</em>.
            </h2>
          </div>
          <p className="lede">
            Each answer is our short reading of one quote. Select it to read the quote in full, where it comes
            from and when it was read.
          </p>
        </header>
        <Matrix now={now} />
        <p className="credit" data-testid="credit">
          <span>{WATCH.source.credit}</span>
          <span className="credit-links">
            <External href={WATCH.source.database}>The archive</External>
            <External href={WATCH.source.openTermsArchive}>Open Terms Archive</External>
            <External href={WATCH.source.license}>ODC-By 1.0</External>
          </span>
        </p>
      </section>

      <Changes />
      <Fixes />
    </main>
  );
}

mount('watch', { meter, scanner: null, ready }, <Watch />);
