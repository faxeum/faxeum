import { findSeeds } from './bip39';
import {
  type Confidence,
  type Fix,
  findApiKeys,
  findEvmKeys,
  findExtendedKeys,
  findPemKeys,
  findSolanaKeys,
  findWifKeys,
  type Hit,
} from './detect';

export interface Position {
  start: number;
  end: number;
  /** 1-based line in the scanned text. */
  line: number;
}

/** A secret found in pasted text. It never carries the secret itself, only a masked preview. */
export interface Finding {
  type: string;
  label: string;
  confidence: Confidence;
  preview: string;
  note: string | null;
  /** Every place the same secret appears, in order. */
  positions: Position[];
  fix: Fix;
}

function lineFinder(text: string): (offset: number) => number {
  const breaks: number[] = [];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) breaks.push(i);
  return (offset) => {
    let lo = 0;
    let hi = breaks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((breaks[mid] ?? 0) < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
}

/** Sorted, non-overlapping spans already claimed by an earlier, more specific detector. */
class Claims {
  private starts: number[] = [];
  private ends: number[] = [];

  claim(start: number, end: number): boolean {
    let lo = 0;
    let hi = this.starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.starts[mid] ?? 0) < start) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && (this.ends[lo - 1] ?? 0) > start) return false;
    if (lo < this.starts.length && (this.starts[lo] ?? 0) < end) return false;
    this.starts.splice(lo, 0, start);
    this.ends.splice(lo, 0, end);
    return true;
  }
}

/**
 * Finds seed phrases, private keys and API keys. Detectors run from most to least specific, and
 * a span claimed by one is skipped by the rest, so an OpenRouter key is not also read as 64 hex.
 */
export async function findSecrets(text: string): Promise<Finding[]> {
  const ordered: Hit[] = [
    ...findPemKeys(text),
    ...findApiKeys(text),
    ...(await findExtendedKeys(text)),
    ...(await findWifKeys(text)),
    ...(await findSolanaKeys(text)),
    ...findEvmKeys(text),
    ...(await findSeeds(text)),
  ];
  const claims = new Claims();
  const lineOf = lineFinder(text);
  const groups = new Map<string, Finding>();
  for (const hit of ordered) {
    if (!claims.claim(hit.start, hit.end)) continue;
    const position = { start: hit.start, end: hit.end, line: lineOf(hit.start) };
    const key = `${hit.type}\u0000${hit.secret}`;
    const found = groups.get(key);
    if (found) {
      found.positions.push(position);
      continue;
    }
    // Copy the visible fields one by one: a field added to Hit later must not leak by default.
    groups.set(key, {
      type: hit.type,
      label: hit.label,
      confidence: hit.confidence,
      preview: hit.preview,
      note: hit.note,
      positions: [position],
      fix: hit.fix,
    });
  }
  const findings = [...groups.values()];
  for (const finding of findings) finding.positions.sort((a, b) => a.start - b.start);
  return findings.sort((a, b) => (a.positions[0]?.start ?? 0) - (b.positions[0]?.start ?? 0));
}

/** The text with every finding replaced by its masked preview, so nothing downstream holds a secret. */
export function redact(text: string, findings: readonly Finding[]): string {
  const spans = findings
    .flatMap((finding) => finding.positions.map((p) => ({ ...p, preview: finding.preview })))
    .sort((a, b) => b.start - a.start);
  let out = text;
  for (const span of spans) out = out.slice(0, span.start) + span.preview + out.slice(span.end);
  return out;
}
