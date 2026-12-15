import { describe, expect, it } from 'vitest';
import scanDoc from '../../docs/scan.md?raw';
import { KEYS, t, type Key } from './copy';
import { ACTION_LINE, CONTROL_LABEL, COVERAGE_LINE, EVIDENCE_LABEL, GAP_KEYS, PARTIAL_PRIORITY_LINE, PRIORITY_LINE, QUANTUM_LINE, TIME_LOCK_LINE } from './components/verdict';

// docs/scan.md explains every label and line of a Solana result. Its wording table must list exactly the keys below,
// each with the text copy.ts has, so the doc and the site never drift apart in either direction.

const DOC_PREFIX = /^(axis|ctl|q[A-Z]|ev[A-Z]|act|prio|val[A-Z]|lockup|cov|tl[A-Z]|nid[A-Z]|kind[A-Z])/;
const DOC_EXTRA: Key[] = [
  'vProgramControlled', 'vImmutable', 'vBuiltin', 'vClosed', 'vNoCriticalAuthority', 'authNotRead', 'setsVerdict', 'todayKey', 'todayMultisig',
  'notChecked', 'custodyNotChecked', 'codeCheckBound', 'srcSolana', 'srcSlot', 'srcSlots', 'srcRpc', 'srcPrices', 'srcHoldings', 'srcBalances',
  'srcTransaction', 'srcTransactions',
  'tokenFrozen',
  // The holder action lines, which ACTION_LINE maps to, the live canary line, and the link texts that fill the canary line.
  'helpSolCalm', 'helpSolPlan', 'helpSolWatch', 'helpSolWatchLive', 'helpCanaryLink', 'helpVaultLink',
];
const want = new Set<Key>([...KEYS.filter((k) => DOC_PREFIX.test(k)), ...DOC_EXTRA]);
const rows = new Map([...scanDoc.matchAll(/^\| `(\w+)` \| (.*) \|$/gm)].map((m) => [m[1], m[2]]));

describe('docs/scan.md', () => {
  it('lists exactly the Scan result keys: none missing, none stale', () => expect([...rows.keys()].sort()).toEqual([...want].sort()));

  it('quotes each one exactly as copy.ts has it', () => {
    for (const key of want) expect(rows.get(key), key).toBe(t(key));
  });

  it('covers every header label, quantum line, evidence word, priority, action line, coverage line, time-lock line and gap line Scan can show', () => {
    const shown = [...[CONTROL_LABEL, QUANTUM_LINE, EVIDENCE_LABEL, PRIORITY_LINE, PARTIAL_PRIORITY_LINE, ACTION_LINE, COVERAGE_LINE, TIME_LOCK_LINE].flatMap((map) => Object.values(map)), ...GAP_KEYS];
    for (const key of shown) expect(want.has(key), key).toBe(true);
  });

  it('uses no risk adjectives', () => expect(scanDoc).not.toMatch(/\b(dangerous|unsafe|risky|vulnerable)\b|critical risk/i));
});
