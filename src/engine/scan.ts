import { type Classification, classify } from './audit/classify';
import { type ParsedFact, parseAnswer } from './audit/parse';
import type { AppId } from './audit/prompts';
import { type Finding, findSecrets, redact } from './keys/scan';

/** An app's answer to read for facts, or a chat to check for keys only. */
export type ScanMode = AppId | 'chat';

export interface AuditFact extends ParsedFact, Classification {}

export interface ScanResult {
  mode: ScanMode;
  findings: Finding[];
  facts: AuditFact[];
  /** The count the app wrote on its "Total:" line. */
  total: number | null;
}

/** Finds and masks secrets first, so no fact ever carries one, then reads and labels the facts. */
export async function scanText(text: string, mode: ScanMode): Promise<ScanResult> {
  const findings = await findSecrets(text);
  if (mode === 'chat') return { mode, findings, facts: [], total: null };
  const { facts, total } = parseAnswer(redact(text, findings), mode);
  return {
    mode,
    findings,
    total,
    facts: facts.map((fact) => ({ ...fact, ...classify(fact.text, fact.hint, fact.filed) })),
  };
}
