import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import {
  APPS,
  type AppId,
  appName,
  createScanner,
  DEMO_ANSWERS,
  installMeter,
  type KeptFact,
  PROMPT_HEADINGS,
  primeAssets,
  promptFor,
  SENSITIVE,
  TOPICS,
} from '../../engine';
import { AuditFile, type Run, Scoreboard, SENSITIVE_TITLES } from '../audit/file';
import { YourCopy } from '../audit/your-copy';
import { Arrow, CopyButton, hostOf, PRIVATE_FIELD, reveal } from '../keys/parts';
import { mount, moveTab, useSite } from '../shell';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const scanner = createScanner((counts) => meter.absorb('worker', counts));
const ready = Promise.all([scanner.ready, primeAssets(document)]);

// Plain links to each app's own site. Following one is navigation the person chooses, not a request.
const SITES: Record<AppId, string> = {
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
  gemini: 'https://gemini.google.com',
  meta: 'https://www.meta.ai',
};

const NO_DRAFTS: Record<AppId, string> = { chatgpt: '', claude: '', gemini: '', meta: '' };

function AppTabs({
  app,
  counts,
  choose,
}: {
  app: AppId;
  counts: Partial<Record<AppId, number>>;
  choose: (app: AppId) => void;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = moveTab(
      event,
      APPS.findIndex(({ id }) => id === app),
    );
    if (next !== null) choose(APPS[next].id);
  };
  return (
    <div className="tabs" role="tablist" aria-label="App" onKeyDown={move}>
      {APPS.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`tab-${id}`}
          className="tab"
          aria-selected={app === id}
          aria-controls="prompt"
          tabIndex={app === id ? 0 : -1}
          onClick={() => choose(id)}
        >
          {name}
          {counts[id] !== undefined && <span className="tab-n">{counts[id]}</span>}
        </button>
      ))}
    </div>
  );
}

function Audit() {
  const site = useSite();
  const [app, setApp] = useState<AppId>('chatgpt');
  const [drafts, setDrafts] = useState(NO_DRAFTS);
  const [runs, setRuns] = useState<Run[]>([]);
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const nextKey = useRef(0);
  const askRef = useRef<HTMLElement>(null);
  const keepsRef = useRef<HTMLElement>(null);
  const name = appName(app);
  const prompt = promptFor(app);

  async function read(jobs: ReadonlyArray<{ app: AppId; text: string }>) {
    if (!site.scanner || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const fresh: Run[] = [];
      for (const job of jobs) {
        const result = await site.scanner.scan(job.text, job.app);
        const key = nextKey.current++;
        const facts = result.facts.map((fact, index) => ({ ...fact, uid: `${key}:${index}` }));
        fresh.push({ key, app: job.app, result, facts });
      }
      // Reading an app again replaces its earlier reading.
      setRuns((previous) => {
        const byApp = new Map(previous.map((run) => [run.app, run]));
        for (const run of fresh) byApp.set(run.app, run);
        return APPS.flatMap(({ id }) => byApp.get(id) ?? []);
      });
      reveal(keepsRef.current);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The scan failed.');
    } finally {
      setBusy(false);
    }
  }

  const ask = (next: AppId) => {
    setApp(next);
    reveal(askRef.current);
  };

  const toggle = (uid: string) =>
    setDropped((previous) => {
      const next = new Set(previous);
      if (!next.delete(uid)) next.add(uid);
      return next;
    });

  const kept = useMemo<KeptFact[]>(
    () =>
      runs.flatMap((run) =>
        run.facts
          .filter((fact) => !dropped.has(fact.uid))
          .map((fact) => ({
            text: fact.text,
            app: run.app,
            provenance: fact.provenance,
            date: fact.date,
            topics: fact.topics,
            sensitive: fact.sensitive,
            location: fact.location,
          })),
      ),
    [runs, dropped],
  );
  const readCount = runs.reduce((sum, run) => sum + run.facts.length, 0);
  const counts = Object.fromEntries(runs.map((run) => [run.app, run.facts.length]));

  return (
    <main className="page tool audit">
      <header className="page-head">
        <p className="kicker">Audit</p>
        <h1 className="h1">
          See what each app <em>keeps</em>.
        </h1>
        <p className="lede">
          Ask ChatGPT, Claude, Gemini and Meta AI what they keep about you, paste the answers here, and get
          every fact sorted, plus your own copy. Nothing leaves this tab.
        </p>
      </header>

      <div className="bench">
        <section className="section" ref={askRef} tabIndex={-1} aria-labelledby="ask-title">
          <div className="section-head">
            <span className="step">1</span>
            <h2 className="h2" id="ask-title">
              Ask each app.
            </h2>
          </div>
          <AppTabs app={app} counts={counts} choose={setApp} />
          <div className="prompt" role="tabpanel" id="prompt" aria-labelledby={`tab-${app}`}>
            <pre className="code">{prompt.replace(/# /g, '#\u00a0')}</pre>
            <div className="actions">
              <CopyButton text={prompt} label="Copy the prompt" className="btn btn-accent" />
              <a className="btn btn-ghost" href={SITES[app]} target="_blank" rel="noopener noreferrer">
                Open {hostOf(SITES[app])}
                <Arrow />
              </a>
            </div>
            <p className="hint">
              Paste it into a new chat in {name} and send it. Then copy the whole answer into step 2.
            </p>
          </div>
          <h3 className="label notes-title">What the prompt asks for</h3>
          <ol className="notes">
            <li>Everything it keeps, one fact per line, under {PROMPT_HEADINGS.length} headings.</li>
            <li>
              <code>[saved]</code> on what you told it, <code>[inferred]</code> on what it worked out itself.
            </li>
            <li>The date it learned each fact, when it knows.</li>
            <li>A total on the last line, so an answer that got cut off shows.</li>
          </ol>
        </section>

        <section className="section" aria-labelledby="paste-title">
          <div className="section-head">
            <span className="step">2</span>
            <h2 className="h2" id="paste-title">
              Paste its answer.
            </h2>
          </div>
          <label className="field-label" htmlFor="answer">
            <span className="label">{name}'s answer</span>
            <span className="label field-count">
              {drafts[app] ? `${drafts[app].length.toLocaleString('en-US')} characters` : 'Empty'}
            </span>
          </label>
          <textarea
            id="answer"
            className="paste"
            data-testid="input"
            value={drafts[app]}
            placeholder={`Paste ${name}'s whole answer here.`}
            onChange={(event) => setDrafts({ ...drafts, [app]: event.target.value })}
            {...PRIVATE_FIELD}
          />
          <div className="actions">
            <button
              type="button"
              className="btn btn-accent"
              data-testid="scan"
              disabled={!site.isReady || !drafts[app].trim()}
              aria-disabled={busy || undefined}
              onClick={() => void read([{ app, text: drafts[app] }])}
            >
              Read it
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              data-testid="demo"
              disabled={!site.isReady}
              aria-disabled={busy || undefined}
              onClick={() => void read(APPS.map(({ id }) => ({ app: id, text: DEMO_ANSWERS[id] })))}
            >
              Try Sam's file
            </button>
            <span className="status" aria-live="polite">
              {busy ? 'Reading…' : failure}
            </span>
          </div>
          <p className="hint">
            Sam is made up: a 29-year-old designer in Lisbon. Sam's file is four answers, each worded the way
            that app answers.
          </p>
          <h3 className="label notes-title">What happens when you read it</h3>
          <ol className="notes">
            <li>
              Keys come first. Seed phrases, private keys and API keys are found and masked before anything
              else reads the text.
            </li>
            <li>Every fact is read, from lists, numbered lines or plain sentences.</li>
            <li>
              Each one is sorted into {TOPICS.length} topics. Sensitive ones are flagged:{' '}
              {SENSITIVE.map((flag) => SENSITIVE_TITLES[flag]).join(', ')}.
            </li>
            <li>
              It all runs in this tab. The meter at the top counts every request:{' '}
              <b>{site.reading.requests}</b> so far.
            </li>
          </ol>
        </section>
      </div>

      <section className="section" ref={keepsRef} tabIndex={-1} aria-labelledby="keeps-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="keeps-title">
            What it keeps.
          </h2>
        </div>
        <Scoreboard runs={runs} onAsk={ask} />
        {runs.length ? (
          <AuditFile runs={runs} dropped={dropped} toggle={toggle} />
        ) : (
          <p className="empty">
            <span className="dot" />
            Nothing read yet. Paste an answer in step 2, or try Sam's file.
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="copy-title">
        <div className="section-head">
          <span className="step">4</span>
          <h2 className="h2" id="copy-title">
            Your copy.
          </h2>
        </div>
        {runs.length ? (
          <YourCopy kept={kept} read={readCount} />
        ) : (
          <p className="empty">
            <span className="dot" />
            Read an answer first. Then download your file as Markdown or JSON, or move it into Claude, Gemini
            or ChatGPT.
          </p>
        )}
      </section>
    </main>
  );
}

mount('audit', { meter, scanner, ready }, <Audit />);
