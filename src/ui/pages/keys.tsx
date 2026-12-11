import { useRef, useState } from 'react';
import fixes from '../../data/fixes.json';
import rulesFile from '../../data/rules.json';
import { createScanner, demoChat, type Finding, installMeter, primeAssets, RULES } from '../../engine';
import { Arrow, FindingCard, hostOf, MORE, PRIVATE_FIELD, reveal, useSteps } from '../keys/parts';
import { LINKS, mount, useSite } from '../shell';
import { day } from '../watch/time';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const scanner = createScanner((counts) => meter.absorb('worker', counts));
const ready = Promise.all([scanner.ready, primeAssets(document)]);

const RULE_FILE = `${LINKS.github}/blob/main/src/data/rules.json`;

// What the code-based detectors in src/engine/keys check, in the order they run.
const WALLET_CHECKS = [
  {
    name: 'Seed phrases',
    how: '12, 15, 18, 21 or 24 BIP-39 words, even across line breaks, numbering and commas.',
  },
  {
    name: 'Ethereum-style private keys',
    how: '64 hex characters in the key range. The words around them decide, so transaction hashes are left alone.',
  },
  {
    name: 'Bitcoin private keys',
    how: 'WIF keys, kept only when the Base58Check checksum and version byte match.',
  },
  {
    name: 'Bitcoin extended private keys',
    how: 'xprv, yprv, zprv, tprv and their kin, checksum and version checked. One unlocks every address of a wallet.',
  },
  {
    name: 'Solana secret keys',
    how: 'Base58, or a list of 64 numbers, tested as an Ed25519 key pair, so transaction signatures are left alone.',
  },
  {
    name: 'SSH, PGP and PEM private keys',
    how: 'Any BEGIN … PRIVATE KEY block, even a cut-off one, and whether a passphrase protects it.',
  },
] as const;

const extra = (rule: (typeof RULES)[number]) =>
  rule.check ? 'decoded' : rule.group ? 'name nearby' : rule.mixed ? 'mixed case' : null;

// Rules that share a label are formats of one key, so they share a row.
const FORMATS = Map.groupBy(RULES, (rule) => rule.label);
const KINDS = RULES.filter((rule) => FORMATS.get(rule.label)?.[0] === rule);

const gitleaks = rulesFile.credits.find((credit) => credit.name === 'gitleaks');

// Each app's own labels for its export, from its help page (src/data/fixes.json).
const EXPORTS = fixes.apps.map((app) => ({
  name: app.name,
  path: app.fixes.export.path,
  url: app.fixes.export.url,
}));
const EXPORTS_READ = fixes.apps
  .flatMap((app) => app.fixes.export.readAt ?? [])
  .sort()
  .at(-1);

const lineCount = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}`;

interface Scan {
  /** Counts the scans, so each one draws its findings from the first step. */
  id: number;
  findings: Finding[];
  lines: number;
}

/** The findings, a hundred cards at a time: a big paste can hold thousands, and drawing them all froze the tab. */
function Findings({ findings }: { findings: readonly Finding[] }) {
  const steps = useSteps<HTMLDivElement>(findings.length, MORE, 'keys');
  return (
    <>
      <div ref={steps.list}>
        {findings.slice(0, steps.limit).map((finding) => (
          <FindingCard key={`${finding.type}:${finding.positions[0]?.start}`} finding={finding} />
        ))}
      </div>
      {steps.rest > 0 && (
        <button
          type="button"
          className="btn btn-sm btn-ghost found-more"
          data-testid="keys-more"
          onClick={steps.show}
        >
          {steps.label}
        </button>
      )}
    </>
  );
}

function Keys() {
  const site = useSite();
  const [input, setInput] = useState('');
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sweeps, setSweeps] = useState(0);
  const foundRef = useRef<HTMLElement>(null);

  async function check(text: string) {
    if (!site.scanner || busy) return;
    setBusy(true);
    setFailure(null);
    setSweeps((n) => n + 1);
    try {
      const { findings } = await site.scanner.scan(text, 'chat');
      setScan((last) => ({ id: (last?.id ?? 0) + 1, findings, lines: text.trimEnd().split('\n').length }));
      reveal(foundRef.current);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The scan failed.');
    } finally {
      setBusy(false);
    }
  }

  const sample = () => {
    if (busy) return;
    const chat = demoChat();
    setInput(chat);
    void check(chat);
  };

  const count = scan?.findings.length ?? 0;
  const lines = scan ? lineCount(scan.lines) : '';

  return (
    <main className="page tool keys">
      <header className="page-head">
        <p className="kicker">Key finder</p>
        <h1 className="h1">
          Find the keys you <em>pasted</em>.
        </h1>
        <p className="lede">
          Seed phrases, private keys and API keys end up in AI chats. Paste a chat or an export, and Faxeum
          finds them, masks them and tells you what to do. Nothing leaves this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="paste-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="paste-title">
            Paste a chat.
          </h2>
        </div>
        <div className="split">
          <div>
            <label className="field-label" htmlFor="chat">
              <span className="label">A chat or an export</span>
              <span className="label field-count">
                {input.trim() ? lineCount(input.trimEnd().split('\n').length) : 'Empty'}
              </span>
            </label>
            <div className="paste-wrap">
              <textarea
                id="chat"
                className="paste"
                data-testid="input"
                value={input}
                placeholder="Paste a whole chat, a config file or an export here."
                onChange={(event) => setInput(event.target.value)}
                {...PRIVATE_FIELD}
              />
              {sweeps > 0 && (
                <span className="sweep-clip" aria-hidden="true">
                  <span key={sweeps} className="sweep" />
                </span>
              )}
            </div>
            <div className="actions">
              <button
                type="button"
                className="btn btn-accent"
                data-testid="scan"
                disabled={!site.isReady || !input.trim()}
                aria-disabled={busy || undefined}
                onClick={() => void check(input)}
              >
                Scan
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="sample"
                disabled={!site.isReady}
                aria-disabled={busy || undefined}
                onClick={sample}
              >
                Try a sample chat
              </button>
              <span className="status" aria-live="polite">
                {busy ? 'Scanning…' : failure}
              </span>
            </div>
            <p className="hint">
              The sample holds the public BIP-39 test phrase and an OpenAI key that is plainly fake.
            </p>
          </div>

          <aside className="side" aria-label="How the scan works">
            <h3 className="label">What happens when you scan</h3>
            <ol className="notes">
              <li>Every check listed in step 3 runs on the text, here in this tab.</li>
              <li>
                Wallet keys are checked by their math, such as checksums and key pairs, not only by their
                shape.
              </li>
              <li>Results show masked previews only. The full value never leaves the scanner.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
            <h3 className="label notes-title">Get a whole history out</h3>
            <ul className="paths">
              {EXPORTS.map((entry) => (
                <li key={entry.name}>
                  <span className="label">{entry.name}</span>
                  {entry.path ? (
                    <span className="path">
                      {entry.path.map((step) => (
                        <span key={step}>{step}</span>
                      ))}
                    </span>
                  ) : (
                    <span className="path path-none">Steps on its help page</span>
                  )}
                  <a
                    href={entry.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${entry.name} help page`}
                  >
                    Help
                    <Arrow />
                  </a>
                </li>
              ))}
            </ul>
            <p className="hint">
              Each app's own labels, from its help page, read {EXPORTS_READ && day(EXPORTS_READ)}. Open the
              chat file in the export and paste it here.
            </p>
          </aside>
        </div>
      </section>

      <section className="section" ref={foundRef} tabIndex={-1} aria-labelledby="found-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="found-title">
            What it found.
          </h2>
        </div>
        {scan ? (
          <div className="found" data-testid="result" data-mode="chat">
            <p className="found-sum" data-testid="keys-summary">
              <b>{count}</b>{' '}
              <span>
                {count === 1 ? 'key' : 'keys'} found in {lines}.{' '}
                {count > 0 ? 'Each one is masked, with what to do about it.' : 'Nothing here to revoke.'}
              </span>
            </p>
            {count === 0 ? (
              <p className="empty">
                <span className="dot" />
                Checked against every pattern in step 3: seed phrases, private keys and {KINDS.length} kinds
                of API key and token.
              </p>
            ) : (
              <Findings key={scan.id} findings={scan.findings} />
            )}
          </div>
        ) : (
          <p className="empty">
            <span className="dot" />
            Nothing scanned yet. Paste a chat in step 1, or try the sample.
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="rules-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="rules-title">
            What it looks for.
          </h2>
        </div>
        <div className="wallets">
          {WALLET_CHECKS.map((check) => (
            <div key={check.name} className="wallet">
              <h3 className="wallet-name">{check.name}</h3>
              <p>{check.how}</p>
            </div>
          ))}
        </div>
        <p className="bip39">
          <span className="chip chip-c">BIP-39</span>
          The last word of a seed phrase carries a checksum of the others. Real phrases pass it; runs of list
          words that fail show only as possible seeds.
        </p>
        <div className="rules-head">
          <h3 className="h3">{KINDS.length} kinds of API key and token</h3>
          <a className="btn btn-sm btn-ghost" href={RULE_FILE} target="_blank" rel="noopener noreferrer">
            Read the rule file
            <Arrow />
          </a>
        </div>
        <ul className="rules">
          {KINDS.map((rule) => {
            const formats = FORMATS.get(rule.label)?.length ?? 1;
            return (
              <li key={rule.id}>
                <span className="rule-name">{rule.label}</span>
                <span className="rule-tags">
                  {formats > 1 ? (
                    <span className="chip chip-dash">{formats} formats</span>
                  ) : (
                    <>
                      {rule.confidence !== 'high' && <span className="chip">{rule.confidence}</span>}
                      {extra(rule) && <span className="chip chip-dash">{extra(rule)}</span>}
                    </>
                  )}
                </span>
                {rule.revoke ? (
                  <a className="rule-revoke" href={rule.revoke} target="_blank" rel="noopener noreferrer">
                    {hostOf(rule.revoke)}
                  </a>
                ) : (
                  <span className="rule-revoke">no single page</span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="fine">
          Patterns match the key's format; some also need the service's name nearby or decode the token first.
          When two match the same text, the one earlier in the file wins.
          {gitleaks && (
            <>
              {' '}
              {gitleaks.adapted.length} of the {RULES.length} patterns are adapted from{' '}
              <a href={gitleaks.url} target="_blank" rel="noopener noreferrer">
                gitleaks
              </a>{' '}
              ({gitleaks.license}).
            </>
          )}
        </p>
      </section>
    </main>
  );
}

mount('keys', { meter, scanner, ready }, <Keys />);
