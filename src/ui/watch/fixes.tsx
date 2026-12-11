import { useState } from 'react';
import { moveTab } from '../shell';
import { External } from './feed';
import { day, FIXES, type Fix, host } from './model';

function Task({ title, fix, linkOnly }: { title: string; fix: Fix | null; linkOnly: boolean }) {
  return (
    <article className="fix" data-testid="fix">
      <h3 className="fix-title">{title}</h3>
      {!fix ? (
        <p className="muted">There is no help page for this.</p>
      ) : linkOnly ? (
        <p className="fix-src">
          <External href={fix.url}>Read it on {host(fix.url)}</External>
        </p>
      ) : (
        <>
          {fix.path && (
            <p className="path">
              {fix.path.map((step) => (
                <span key={step}>{step}</span>
              ))}
            </p>
          )}
          <ol className="steps">
            {fix.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {fix.note && (
            <blockquote className="fix-note" cite={fix.url}>
              <p>{fix.note}</p>
            </blockquote>
          )}
          <p className="fix-src">
            <External href={fix.url}>{host(fix.url)}</External>
            {fix.readAt && <span className="muted">read {day(fix.readAt)}</span>}
          </p>
        </>
      )}
    </article>
  );
}

export function Fixes() {
  const [active, setActive] = useState(FIXES.apps[0].id);
  const app = FIXES.apps.find((entry) => entry.id === active) ?? FIXES.apps[0];
  return (
    <section className="section fixes" id="fix" aria-labelledby="fix-title">
      <header className="watch-head">
        <div>
          <p className="kicker">Fix it</p>
          <h2 className="h2" id="fix-title">
            Turn it <em>off</em>.
          </h2>
        </div>
        <p className="lede">
          Where the switches are in the four apps the audit reads. The steps and notes are each vendor's own
          words, copied from its help pages.
        </p>
      </header>
      <div
        className="tabs"
        role="tablist"
        aria-label="App"
        onKeyDown={(event) => {
          const next = moveTab(event, FIXES.apps.indexOf(app));
          if (next !== null) setActive(FIXES.apps[next].id);
        }}
      >
        {FIXES.apps.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`fix-tab-${entry.id}`}
            aria-selected={entry.id === active}
            aria-controls="fix-panel"
            tabIndex={entry.id === active ? 0 : -1}
            className="tab"
            onClick={() => setActive(entry.id)}
          >
            {entry.name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="fix-panel" aria-labelledby={`fix-tab-${app.id}`} className="fix-panel">
        {app.linkOnly && <p className="fix-linkonly">{app.linkOnly}</p>}
        <div className="fix-grid">
          {FIXES.tasks.map((task) => (
            <Task
              key={task.id}
              title={task.text}
              fix={app.fixes[task.id] ?? null}
              linkOnly={Boolean(app.linkOnly)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
