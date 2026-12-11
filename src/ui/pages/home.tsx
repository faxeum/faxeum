import { useEffect, useRef } from 'react';
import {
  APPS,
  type AuditFact,
  CSP,
  DEMO_ANSWERS,
  demoChat,
  type Finding,
  installMeter,
  primeAssets,
  scanText,
  TOPICS,
} from '../../engine';
import { type FileTopic, startScene } from '../home/scene';
import { CONFIDENCE_CHIP, hostOf } from '../keys/parts';
import { CA, CaCopy, LINKS, Mark, mount, useSite } from '../shell';

interface TopicRow extends FileTopic {
  id: string;
  count: number;
  quote: string;
  sensitive: boolean;
}

interface Sam {
  total: number;
  apps: { id: string; name: string; count: number }[];
  topics: TopicRow[];
  findings: Finding[];
  chatLines: number;
}

// The row shows one fact per topic: the first that fits on a line, else the shortest.
function quote(facts: readonly AuditFact[]): string {
  const fits = facts.find((fact) => fact.text.length <= 40);
  const shortest = [...facts].sort((a, b) => a.text.length - b.text.length)[0];
  return ((fits ?? shortest)?.text ?? '').replace(/\.$/, '');
}

/** Sam's demo file and sample chat, read by the same engine the audit and the key finder use. */
async function readSam(): Promise<Sam> {
  const results = await Promise.all(APPS.map((app) => scanText(DEMO_ANSWERS[app.id], app.id)));
  const chat = demoChat();
  const { findings } = await scanText(chat, 'chat');
  const facts = results.flatMap((result) => result.facts);
  const topics = TOPICS.map((topic): TopicRow => {
    const own = facts.filter((fact) => fact.topics[0] === topic);
    return {
      id: topic,
      label: topic.toUpperCase(),
      count: own.length,
      quote: quote(own),
      sensitive: own.some((fact) => fact.sensitive.length > 0),
      facts: own.map((fact) => ({ text: fact.text, sensitive: fact.sensitive.length > 0 })),
    };
  }).filter((topic) => topic.count > 0);
  return {
    total: facts.length,
    apps: APPS.map((app, i) => ({ id: app.id, name: app.name, count: results[i]?.facts.length ?? 0 })),
    topics,
    findings,
    chatLines: chat.split('\n').length,
  };
}

// Word for word from both versions, as recorded by Open Terms Archive (ODC-By 1.0).
const GEMINI_CHANGE = {
  date: '2026-11-16',
  shown: '16 Nov 2026',
  document: 'Privacy Policy',
  source:
    'https://github.com/OpenTermsArchive/genai-eu-versions/commit/43ee520712ae92237cdcf77e89954666c094998c',
};

const CSP_LINES = CSP.split('; ');

function Hero() {
  const { reading } = useSite();
  return (
    <section className="hero" aria-label="Faxeum">
      <p className="live">
        <i />
        <span>Live</span>
        <b>{reading.bytesSent} bytes</b>
        <span>of your data sent</span>
      </p>
      <h1>
        <span className="line">
          <span>AI keeps a file on you.</span>
        </span>
        <span className="line accent">
          <span>Keep yours.</span>
        </span>
      </h1>
      <div className="side">
        <p className="sub">
          See what ChatGPT, Claude, Gemini and Meta&nbsp;AI keep about you, catch the keys you pasted into
          chats, and take home your own copy. About 60&nbsp;seconds per&nbsp;app.
        </p>
        <div className="ctas">
          <a className="btn btn-accent" href="/audit/">
            Run the audit
          </a>
          <a className="btn btn-ghost" href="/watch/">
            See what changed
          </a>
        </div>
        {CA && (
          <p className="ca hero-ca">
            <b>$FAX</b>
            <CaCopy />
          </p>
        )}
      </div>
      <ul className="proof">
        <li>
          <b>Runs in your browser</b>
          <span>Your file never leaves this tab.</span>
        </li>
        <li>
          <b>
            CSP <code>connect-src 'none'</code>
          </b>
          <span>No fetch, upload, beacon or socket can leave the page.</span>
        </li>
        <li>
          <b>Zero-request test in CI</b>
          <span>Every build loads the page and fails on a single request.</span>
        </li>
        <li>
          <b>Open source, MIT</b>
          <span>Read every line, or run it yourself.</span>
        </li>
      </ul>
      <Mark className="mark-still" />
    </section>
  );
}

function File({ sam }: { sam: Sam }) {
  return (
    <section className="file" aria-labelledby="file-title">
      <div className="pin">
        <div className="file-copy">
          <p className="kicker">Demo · Sam's file</p>
          <h2 id="file-title">
            Four AI apps keep <em>{sam.total} facts</em> on&nbsp;Sam.
          </h2>
          <p className="body">
            Sam is made up. Their answers went through the same code yours will, sorted by what each fact
            gives away.
          </p>
          <ol className="rows" aria-label="What the file holds">
            {sam.topics.map((topic) => (
              <li key={topic.id} className={topic.sensitive ? 'sens' : undefined}>
                <b>{topic.id}</b>
                <span>{topic.count}</span>
                <q>{topic.quote}</q>
              </li>
            ))}
          </ol>
          <p className="rows-foot">
            {sam.apps.map((app) => (
              <span key={app.id}>
                {app.name} <b>{app.count}</b>
              </span>
            ))}
            <span className="sens-key">Special category</span>
          </p>
        </div>
      </div>
    </section>
  );
}

function Keep() {
  return (
    <section className="keep" aria-labelledby="keep-title">
      <div className="pin">
        <div className="keep-copy">
          <p className="kicker">Your copy</p>
          <h2 id="keep-title">Keep yours.</h2>
          <p className="body">
            Every fact, sorted, saved to your own device as Markdown and JSON. Paste blocks move what you keep
            into the assistant you trust. Nothing is uploaded, and the page can prove it.
          </p>
          <div className="ctas">
            <a className="btn btn-accent" href="/audit/">
              Run the audit
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function More({ sam }: { sam: Sam }) {
  return (
    <section className="more" aria-labelledby="more-title">
      <header className="more-head">
        <p className="kicker">Same tab</p>
        <h2 className="h2" id="more-title">
          Two more things <em>worth checking.</em>
        </h2>
      </header>

      <article className="tool">
        <div className="tool-copy">
          <p className="kicker">Key finder</p>
          <h3 className="h3">Find the keys you pasted.</h3>
          <p>
            Seed phrases, private keys and API keys end up in AI chats. Paste a chat or an export, and Faxeum
            finds them, masks them and tells you what to do.
          </p>
          <a className="btn btn-ghost btn-sm" href="/keys/">
            Open the key finder
          </a>
        </div>
        <div className="finds">
          <p className="finds-head">
            <span>Sample chat</span>
            <span>{sam.chatLines} lines</span>
            <b>{sam.findings.length} found</b>
          </p>
          {sam.findings.map((finding) => (
            <article className="find" key={finding.type}>
              <div className="find-top">
                <b>{finding.label}</b>
                <span className={CONFIDENCE_CHIP[finding.confidence]}>{finding.confidence} confidence</span>
                <span className="find-line">
                  {finding.positions.length > 1 ? 'Lines' : 'Line'}{' '}
                  {finding.positions.map((position) => position.line).join(', ')}
                </span>
              </div>
              <code className="find-preview">{finding.preview}</code>
              <p>{finding.fix.steps[0]}</p>
              {finding.fix.url && <a href={finding.fix.url}>Revoke it at {hostOf(finding.fix.url)}</a>}
            </article>
          ))}
        </div>
      </article>

      <article className="tool">
        <div className="tool-copy">
          <p className="kicker">Policy watch</p>
          <h3 className="h3">What 10 AI apps say.</h3>
          <p>
            Training, retention, human review and ads, quoted word for word from each app's own terms and
            checked every day. When a line changes, you see both versions.
          </p>
          <a className="btn btn-ghost btn-sm" href="/watch/">
            See the policy watch
          </a>
        </div>
        <figure className="diff">
          <figcaption>
            <b>Gemini</b>
            <span>{GEMINI_CHANGE.document}</span>
            <time dateTime={GEMINI_CHANGE.date}>{GEMINI_CHANGE.shown}</time>
          </figcaption>
          <blockquote className="was">
            <span aria-hidden="true">−</span>
            <p>
              Temporary chats and chats you have when <del>Keep Activity is off</del> are retained with your
              account for <del>72&nbsp;hours</del> and used to:
            </p>
          </blockquote>
          <blockquote className="now">
            <span aria-hidden="true">+</span>
            <p>
              Temporary chats and chats you have when <ins>your History setting is off</ins> are retained with
              your account for <ins>around two&nbsp;months</ins> and used to:
            </p>
          </blockquote>
          <a className="diff-src" href={GEMINI_CHANGE.source}>
            Both versions, recorded by <span className="nowrap">Open Terms Archive</span>
          </a>
        </figure>
      </article>
    </section>
  );
}

function Proofs() {
  return (
    <section className="proofs" aria-labelledby="proofs-title">
      <div className="proofs-head">
        <p className="kicker">Proof</p>
        <h2 className="h2" id="proofs-title">
          Don't trust us. <em>Check.</em>
        </h2>
        <p className="lede">
          Nothing you paste leaves this tab. The browser enforces it, a test checks it on every build, and you
          can watch it yourself.
        </p>
      </div>
      <pre className="csp">
        {CSP_LINES.map((line, i) => (
          <span key={line} className={line.startsWith('connect-src') ? 'hot' : undefined}>
            {line}
            {i < CSP_LINES.length - 1 ? ';' : ''}
          </span>
        ))}
      </pre>
      <ol className="checks">
        <li>
          <b>01</b>
          <h3>The rules</h3>
          <p>
            Every page ships with the policy above. <code>connect-src 'none'</code> blocks every fetch,
            upload, beacon and socket, and the other lines shut out outside scripts, images and fonts: no
            analytics.
          </p>
        </li>
        <li>
          <b>02</b>
          <h3>The network tab</h3>
          <p>
            Open your browser's developer tools at Network, then run the audit with your own answers. Nothing
            new appears.
          </p>
        </li>
        <li>
          <b>03</b>
          <h3>The test</h3>
          <p>Every build opens each page in a real browser and fails on a single request.</p>
          <a href={LINKS.ci}>See the runs</a>
        </li>
        <li>
          <b>04</b>
          <h3>The code</h3>
          <p>Open source under MIT. Read every line, or run it on your own machine.</p>
          <a href={LINKS.github}>Read the source</a>
        </li>
      </ol>
    </section>
  );
}

function Home({ sam }: { sam: Sam }) {
  const { ready } = useSite();
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    const start = () => {
      if (live && main.current) stop = startScene(sam.topics, main.current);
    };
    ready.then(start, start);
    return () => {
      live = false;
      stop?.();
    };
  }, [ready, sam]);
  return (
    <main ref={main}>
      <Hero />
      <File sam={sam} />
      <Keep />
      <More sam={sam} />
      <Proofs />
    </main>
  );
}

const meter = installMeter();
const ready = primeAssets(document);
readSam().then(
  (sam) => mount('home', { meter, scanner: null, ready }, <Home sam={sam} />),
  () => document.body.classList.remove('opening'),
);
