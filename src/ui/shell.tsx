import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  StrictMode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { CSP, type Meter, type MeterReading, type Scanner } from '../engine';
import { CopyButton } from './keys/parts';
import { MARK, MARK_VIEWBOX } from './mark';
import { OPEN_TOOLS, SOON_TOOLS, type ToolLink } from './release';

export const LINKS = {
  github: 'https://github.com/faxeum/faxeum',
  ci: 'https://github.com/faxeum/faxeum/actions',
  x: 'https://x.com/faxeum',
  ota: 'https://opentermsarchive.org',
} as const;

/** The $FAX contract address. Set it at launch; until then the site says "CA at launch". */
export const CA: string | null = '0x4781e389D47A2ceA1a88c28D21D97b474A271934';

/** The contract address as a copy button, shortened on screen; the full address is what gets copied. */
export function CaCopy() {
  if (!CA) return <span>CA at launch</span>;
  return <CopyButton className="ca-copy" text={CA} label={`${CA.slice(0, 6)}…${CA.slice(-4)}`} />;
}

// `short` makes room in the nav once "More tools" joins it, on phones and narrow laptops (see base.css).
const PAGES = [
  { id: 'audit', href: '/audit/', label: 'Audit', short: 'Audit' },
  { id: 'keys', href: '/keys/', label: 'Key finder', short: 'Keys' },
  { id: 'watch', href: '/watch/', label: 'Policy watch', short: 'Watch' },
  { id: 'board', href: '/board/', label: 'Board', short: 'Board' },
] as const;

/** Tools opened after launch: the nav lists them under "More tools", the footer and 404 with the rest. */
export const MORE_TOOLS = OPEN_TOOLS.filter((tool) => !PAGES.some((link) => link.id === tool.id));

export interface SiteDeps {
  meter: Meter;
  /** Only the pages that scan start the Worker. */
  scanner: Scanner | null;
  /** Resolves once everything the page will ever need is loaded. The meter starts counting then. */
  ready: Promise<unknown>;
}

interface SiteState extends SiteDeps {
  isReady: boolean;
  reading: MeterReading;
  error: string | null;
}

const SiteContext = createContext<SiteState | null>(null);

export function useSite(): SiteState {
  const site = useContext(SiteContext);
  if (!site) throw new Error('useSite needs a <Shell> above it.');
  return site;
}

export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={MARK_VIEWBOX} aria-hidden="true">
      <path d={MARK} fillRule="evenodd" />
    </svg>
  );
}

/** Arrow keys, Home and End on a tablist: focuses the new tab and returns its index, or null for any other key. */
export function moveTab(event: KeyboardEvent<HTMLElement>, current: number): number | null {
  const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
  const last = tabs.length - 1;
  const moves: Record<string, number> = {
    ArrowRight: current === last ? 0 : current + 1,
    ArrowLeft: current === 0 ? last : current - 1,
    Home: 0,
    End: last,
  };
  const next = moves[event.key];
  if (next === undefined) return null;
  event.preventDefault();
  tabs[next]?.focus();
  return next;
}

/**
 * A <details> that closes like a menu: Escape (focus goes back to its summary), a click anywhere else, or focus
 * moving on past it (left open, it would cover the next field on a phone).
 */
function useMenu(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const close = (event: Event) => {
      const details = ref.current;
      if (!details?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        if (details.contains(document.activeElement)) details.querySelector('summary')?.focus();
      } else if (details.contains(event.target as Node)) return;
      details.open = false;
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [ref]);
}

/** True for a moment each time the meter counts something new, so the dot can show it. */
function usePing(count: number): boolean {
  const [ping, setPing] = useState(false);
  const last = useRef(count);
  useEffect(() => {
    if (count <= last.current) return;
    last.current = count;
    setPing(true);
    const timer = window.setTimeout(() => setPing(false), 650);
    return () => window.clearTimeout(timer);
  }, [count]);
  return ping;
}

function MeterPill() {
  const { reading, isReady, error } = useSite();
  const ref = useRef<HTMLDetailsElement>(null);
  useMenu(ref);
  const ping = usePing(reading.requests + reading.blocked);
  return (
    <details className="meter" ref={ref}>
      <summary>
        <span className="sr-only">Network meter: </span>
        <span className={`dot${reading.started ? ' live' : ''}${ping ? ' ping' : ''}`} />
        {isReady ? <span data-testid="ready">Live</span> : <span>Loading</span>}
        <span>
          <b data-testid="meter-bytes">{reading.bytesSent}</b> bytes sent
        </span>
      </summary>
      <div className="meter-panel">
        <p data-testid="meter-state">
          {reading.started
            ? 'Counting since the page finished loading.'
            : 'Starts counting once the page has loaded.'}
        </p>
        {error && <p role="alert">{error}</p>}
        <dl>
          <div>
            <dt>Requests</dt>
            <dd data-testid="meter-requests">{reading.requests}</dd>
          </div>
          <div>
            <dt>Bytes sent</dt>
            <dd>{reading.bytesSent}</dd>
          </div>
          <div>
            <dt>Blocked</dt>
            <dd data-testid="meter-blocked">{reading.blocked}</dd>
          </div>
        </dl>
        {reading.entries.length > 0 && (
          <ol data-testid="meter-entries">
            {meterLines(reading).map(([line, count]) => (
              <li key={line}>
                {line}
                {count > 1 && <span className="muted"> ×{count}</span>}
              </li>
            ))}
          </ol>
        )}
        <p className="muted">The rules this page runs under. The browser enforces them, not us:</p>
        <code className="code" data-testid="csp">
          {CSP}
        </code>
      </div>
    </details>
  );
}

// A style or script added to the page after it loaded (most often by a browser extension) is refused by the CSP and
// shows up here: say that in words, and fold repeats into one line with a count.
const ADDED: Record<string, string> = {
  style: 'a style',
  script: 'a script',
  img: 'an image',
  font: 'a font',
};
function meterLines(reading: MeterReading): [string, number][] {
  const lines = new Map<string, number>();
  for (const entry of reading.entries) {
    const directive = /^csp:(\w+)-src/.exec(entry.kind)?.[1];
    const line =
      directive && entry.url === 'inline'
        ? `Refused ${ADDED[directive] ?? 'something'} added to this page, often by a browser extension. Nothing was sent.`
        : `${entry.blocked ? 'Blocked' : 'Tried'} ${entry.kind} to ${entry.url} (${entry.bytes} bytes)`;
    lines.set(line, (lines.get(line) ?? 0) + 1);
  }
  return [...lines];
}

function MoreTools({ page }: { page: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useMenu(ref);
  const here = MORE_TOOLS.some((tool) => tool.id === page);
  return (
    <details className="more-tools" ref={ref} data-testid="more-tools">
      <summary className={here ? 'here' : undefined}>
        <span className="long">More tools</span>
        <span className="short">More</span>
      </summary>
      <ul className="more-panel">
        {MORE_TOOLS.map((tool) => (
          <li key={tool.id}>
            <a href={tool.href} aria-current={page === tool.id ? 'page' : undefined}>
              <b>{tool.title}</b>
              <span>{tool.text}</span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * On a built tool that is not open yet: says so, and points to the board. It comes first in the page, so a screen
 * reader or the keyboard meets it before the tool; on a phone it keeps to one line.
 */
function PreviewBar({ tool }: { tool: ToolLink }) {
  return (
    <aside className="preview-bar" data-testid="preview-bar" aria-label="Preview">
      <b>Preview</b>
      <span className="long">{tool.title} opens soon.</span>
      <span className="short">Opens soon.</span>
      <a href="/board/">See the board</a>
    </aside>
  );
}

function Nav({ page }: { page: string }) {
  return (
    <header className="nav">
      <a className="brand" href="/" aria-label="Faxeum home">
        <Mark />
        <span>Faxeum</span>
      </a>
      <span className="ca">
        <b>$FAX</b>
        <CaCopy />
      </span>
      <MeterPill />
      <nav className="links" aria-label="Tools">
        {PAGES.map((link) => (
          <a key={link.id} href={link.href} aria-current={page === link.id ? 'page' : undefined}>
            <span className="long">{link.label}</span>
            <span className="short">{link.short}</span>
          </a>
        ))}
        {MORE_TOOLS.length > 0 && <MoreTools page={page} />}
      </nav>
      <a className="btn btn-accent nav-cta" href="/audit/">
        Run the audit
      </a>
    </header>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <div className="foot-mark">
        <Mark />
        <p className="lede">
          <span className="nowrap">AI keeps a file on you.</span> <span className="nowrap">Keep yours.</span>
        </p>
      </div>
      <div>
        <h2>Tools</h2>
        <ul>
          {PAGES.map((link) => (
            <li key={link.id}>
              <a href={link.href}>{link.label}</a>
            </li>
          ))}
          {MORE_TOOLS.map((tool) => (
            <li key={tool.id}>
              <a href={tool.href}>{tool.title}</a>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2>Proof</h2>
        <ul>
          <li>
            <a href={LINKS.github}>Source code, MIT</a>
          </li>
          <li>
            <a href={LINKS.ci}>Zero-request test in CI</a>
          </li>
          <li>
            <a href={`${LINKS.github}/blob/main/SECURITY.md`}>Security</a>
          </li>
        </ul>
      </div>
      <div className="foot-fax">
        <h2>$FAX</h2>
        <ul>
          <li>
            <CaCopy />
          </li>
          <li>
            <a href={LINKS.x}>X: @faxeum</a>
          </li>
          <li>
            <a href={LINKS.ota}>Policy data: Open Terms Archive</a>
          </li>
        </ul>
      </div>
      <div className="foot-legal">
        <span>Runs in your browser. Nothing you paste leaves it.</span>
        <span>Not affiliated with any company or app named on this site.</span>
      </div>
    </footer>
  );
}

export function Shell({ page, deps, children }: { page: string; deps: SiteDeps; children: ReactNode }) {
  const [isReady, setReady] = useState(false);
  const [reading, setReading] = useState<MeterReading>(() => deps.meter.read());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => deps.meter.subscribe(setReading), [deps.meter]);
  const soon = SOON_TOOLS.find((tool) => tool.id === page);
  useEffect(() => {
    // The skip link's target: pages don't name their main, so the shell does (focusable, without a tab stop).
    const main = document.querySelector('main');
    if (main && !main.id) Object.assign(main, { id: 'main', tabIndex: -1 });
  }, []);
  useEffect(() => {
    // Everything the page needs is loaded by now, so from here on every request counts.
    deps.ready.then(
      () => {
        deps.meter.start();
        setReady(true);
      },
      () => setError('The page could not finish loading. Reload to try again.'),
    );
  }, [deps.ready, deps.meter]);
  return (
    <SiteContext.Provider value={{ ...deps, isReady, reading, error }}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      {soon && <PreviewBar tool={soon} />}
      <Nav page={page} />
      {children}
      <Footer />
    </SiteContext.Provider>
  );
}

export function mount(page: string, deps: SiteDeps, content: ReactNode) {
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <Shell page={page} deps={deps}>
        {content}
      </Shell>
    </StrictMode>,
  );
}
