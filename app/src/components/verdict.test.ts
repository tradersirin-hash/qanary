import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { Authority, ControlRow, KeyKind, Multisig, ProgramControl, ReadInfo, SolanaReport } from '../lib/solana';
import type { Tone } from './ui';
import { t } from '../copy';
import {
  accountAxes,
  ACTION_LINE,
  actionPlan,
  authorityAxes,
  authorityBadge,
  CONTROL_LABEL,
  controlBadge,
  controlEvidence,
  COVERAGE_LINE,
  coverageNotes,
  decidingRow,
  EVIDENCE_LABEL,
  holds,
  keysToAct,
  PRIORITY_LINE,
  programAxes,
  QUANTUM_LINE,
  rowEvidence,
  rowsAxes,
  sourceParts,
  todayNote,
  verdictOf,
  walletAxes,
  type ActionPlan,
  type CardVerdict,
  type CoverageId,
  type RowEvidence,
} from './verdict';

const KEY: Authority = { address: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG' as Address, kind: 'exposed' };
const OTHER_KEY: Authority = { address: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar' as Address, kind: 'exposed' };
const PDA: Authority = { address: 'CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ' as Address, kind: 'pda' };
const multisig = (m: number, signers: Authority[]): NonNullable<Authority> => ({
  ...KEY,
  multisig: { m, signers: signers.flatMap((s) => (s ? [{ address: s.address, kind: s.kind }] : [])) },
});
/** 2-of-4 with two Ed25519 keys: both must be derived. */
const MULTISIG = multisig(2, [KEY, OTHER_KEY, PDA, PDA]);
/** 2-of-3 listing one key twice: that key alone fills both required slots, as the token program counts them. */
const REPEATED = multisig(2, [KEY, KEY, OTHER_KEY]);
const ONE_OF_TWO = multisig(1, [KEY, OTHER_KEY]);
/** 2-of-3 with one Ed25519 key: the program-derived signers are needed, so it is of kind 'pda', as multisigAuthority sets it. */
const PDA_MS: Authority = { ...multisig(2, [KEY, PDA, PDA]), kind: 'pda' };

const row = (label: ControlRow['label'], authority: Authority | undefined, critical = true): ControlRow => ({ label, authority, critical });

/** The header a card shows: its tone and its label. */
const header = (v: CardVerdict) => [v.tone, CONTROL_LABEL[v.control]];

describe('authorityBadge', () => {
  it('marks a lone Ed25519 key red, a multisig amber, a revoked authority as none and an unread one as not read', () => {
    expect(authorityBadge(KEY)).toEqual(['bad', 'authExposed']);
    expect(authorityBadge(MULTISIG)).toEqual(['warn', 'authMultisigExposed']);
    expect(authorityBadge({ ...MULTISIG, kind: 'pda' })).toEqual(['warn', 'authMultisigPda']);
    expect(authorityBadge(PDA)).toEqual(['warn', 'authPda']);
    expect(authorityBadge(null)).toEqual(['good', 'authNone']);
    expect(authorityBadge(undefined)).toEqual(['muted', 'authNotRead']);
  });

  it('marks a multisig red when one derived key meets its threshold', () => {
    expect(authorityBadge(ONE_OF_TWO)).toEqual(['bad', 'authMultisigExposed']);
    expect(authorityBadge(REPEATED)).toEqual(['bad', 'authMultisigExposed']);
    expect(header(rowsAxes([row('rowMintAuthority', ONE_OF_TWO)]))).toEqual(['bad', 'ctlMultisig']);
    expect(todayNote([REPEATED])).toBe('todayKey');
  });
});

describe('controlled card headers', () => {
  it('never says no authority is left while a Token-2022 mint still has a metadata key', () => {
    const mint = [
      row('rowMintAuthority', null),
      row('rowFreezeAuthority', null),
      row('rowMetadataUpdate', KEY, false),
      row('rowMetadataPointer', null, false),
    ];
    expect(header(rowsAxes(mint))).toEqual(['info', 'vNoCriticalAuthority']);
    expect(header(rowsAxes(mint.map((r) => ({ ...r, authority: null }))))).toEqual(['good', 'ctlRevoked']);
  });

  it('is red for a lone key, amber when only multisigs or program-derived addresses hold the critical rows', () => {
    expect(header(rowsAxes([row('rowMintAuthority', MULTISIG), row('rowFreezeAuthority', KEY)]))).toEqual(['bad', 'ctlSingleKey']);
    expect(header(rowsAxes([row('rowMintAuthority', MULTISIG), row('rowFreezeAuthority', MULTISIG)]))).toEqual(['warn', 'ctlMultisig']);
    expect(header(rowsAxes([row('rowMintAuthority', PDA), row('rowFreezeAuthority', null)]))).toEqual(['warn', 'vProgramControlled']);
  });

  it('claims nothing weaker than a lone key while a critical authority was not read', () => {
    expect(header(rowsAxes([row('rowMintAuthority', undefined), row('rowFreezeAuthority', null)]))).toEqual(['muted', 'ctlNotIdentified']);
    expect(header(rowsAxes([row('rowMintAuthority', undefined), row('rowFreezeAuthority', MULTISIG)]))).toEqual(['muted', 'ctlNotIdentified']);
    expect(header(rowsAxes([row('rowMintAuthority', undefined), row('rowFreezeAuthority', KEY)]))).toEqual(['bad', 'ctlSingleKey']);
    expect(header(rowsAxes([row('rowMintAuthority', null), row('rowFreezeAuthority', null), row('rowMetadataUpdate', undefined, false)]))).toEqual(['good', 'ctlRevoked']);
  });
});

describe('program and program-owned account headers', () => {
  it('calls a program without upgrade authority "No upgrade key", nothing more', () => {
    expect([...header(programAxes(null)), programAxes(null).body]).toEqual(['good', 'vImmutable', 'upgradeNone']);
    expect([...header(programAxes(KEY)), programAxes(KEY).body]).toEqual(['bad', 'ctlSingleKey', 'upgradeExposed']);
  });

  it('does not vouch for an account whose owner program is immutable or could not be read', () => {
    expect(header(accountAxes(undefined))).toEqual(['muted', 'vProgramControlled']);
    expect(accountAxes(undefined).quantum).toBe('owner_not_read');
    expect(header(accountAxes(null))).toEqual(['info', 'vProgramControlled']);
    expect(header(accountAxes(PDA))).toEqual(['info', 'vProgramControlled']);
    expect(header(accountAxes(KEY))).toEqual(['bad', 'vProgramControlled']);
  });

  it('badges a closed, built-in or unread upgrade control', () => {
    expect(controlBadge('closed')).toEqual(['muted', 'vClosed']);
    expect(controlBadge('builtin')).toEqual(['good', 'vBuiltin']);
    expect(controlBadge(undefined)).toEqual(['muted', 'authNotRead']);
    expect(controlBadge(KEY)).toEqual(authorityBadge(KEY));
  });

  it('reads a closed or built-in program from the account itself', () => {
    expect(controlEvidence('closed')).toEqual({ level: 'verified', controller: null });
    expect(controlEvidence('builtin')).toEqual({ level: 'verified', controller: null });
    for (const c of [undefined, null, KEY, PDA] as ProgramControl[]) expect(controlEvidence(c)).toEqual(rowEvidence(c as Authority | undefined));
  });
});

describe('todayNote', () => {
  it('explains what an attack would need, only when an exposed key is shown', () => {
    expect(todayNote([KEY, MULTISIG])).toBe('todayKey');
    expect(todayNote([MULTISIG, null])).toBe('todayMultisig');
    expect(todayNote([PDA, null, undefined])).toBeNull();
  });
});

// Scan v2: the two-axis verdict.

const ADDRESS = 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG' as Address;
const READ: ReadInfo = { slots: { min: 1n, max: 1n }, at: 0, rpcHost: 'solana-rpc.publicnode.com', jupiter: 'none' };
const CRITICAL: ControlRow['label'][] = ['rowMintAuthority', 'rowFreezeAuthority', 'rowPermanentDelegate'];
/** Critical rows in card order: mint, freeze, permanent delegate. */
const critical = (...authorities: (Authority | undefined)[]) => authorities.map((a, i) => row(CRITICAL[i], a));

const mintReport = (rows: ControlRow[]): SolanaReport => ({ kind: 'controlled', title: 'mintTitle', body: 'mintBody', subject: 'authority', rows, address: ADDRESS, read: READ });
const programDataReport = (a: Authority | undefined): SolanaReport => ({
  kind: 'controlled', title: 'programDataTitle', body: 'programDataBody', subject: 'authority', rows: [row('rowUpgradeAuthority', a)], address: ADDRESS, read: READ,
});
const bufferReport = (a: Authority | undefined): SolanaReport => ({
  kind: 'controlled', title: 'bufferTitle', body: 'bufferBody', subject: 'authority', rows: [row('rowBufferAuthority', a)], address: ADDRESS, read: READ,
});
const programReport = (control: ProgramControl): SolanaReport => ({ kind: 'program', control, address: ADDRESS, read: READ });
const accountReport = (ownerControl: ProgramControl): SolanaReport => ({ kind: 'account', owner: ADDRESS, ownerControl, address: ADDRESS, read: READ });
const walletReport = (key: KeyKind, sol: number, tokens = 0, tokensAvailable = true): SolanaReport => ({
  kind: 'wallet', key, sol, tokensAvailable, pricesPartial: false, pricesFailed: false, symbolsFailed: false, address: ADDRESS, read: READ,
  tokens: Array.from({ length: tokens }, () => ({ mint: ADDRESS, amount: 1n, uiAmount: 1 })),
});
const tokenAccountReport = (owner: Authority | undefined, amount: number | null): SolanaReport => ({
  kind: 'controlled', title: 'tokenAccountTitle', body: 'tokenAccountBody', subject: 'holding', rows: [row('rowOwner', owner)],
  value: { scope: 'balance', mint: ADDRESS, amount, amountText: amount === null ? null : String(amount), price: amount === 0 ? 'zero' : amount === null ? 'not_computed' : 'none' },
  scanTarget: ADDRESS, mintTarget: ADDRESS, address: ADDRESS, read: READ,
});
const stakeReport = (withdrawer: Authority | undefined, sol: number): SolanaReport => ({
  kind: 'controlled', title: 'stakeTitle', body: 'stakeBody', subject: 'holding', sol,
  rows: [row('rowWithdrawer', withdrawer), row('rowStaker', OTHER_KEY, false)], address: ADDRESS, read: READ,
});

/** The fields the truth tables state; counts and keys are absent unless set. */
const axesOf = (v: CardVerdict) => ({ tone: v.tone, control: v.control, counts: v.counts, quantum: v.quantum, keys: v.keys, basisRow: v.basisRow, decidingRow: v.decidingRow });

describe('keysToAct', () => {
  it('counts the distinct Ed25519 keys that can use an authority', () => {
    expect(keysToAct(KEY)).toBe(1);
    expect(keysToAct(MULTISIG)).toBe(2);
    expect(keysToAct(REPEATED)).toBe(1);
    expect(keysToAct(ONE_OF_TWO)).toBe(1);
    expect(keysToAct(PDA)).toBeNull();
    expect(keysToAct(PDA_MS)).toBeNull();
    expect(keysToAct(null)).toBeNull();
    expect(keysToAct(undefined)).toBeNull();
  });
});

describe('rowEvidence', () => {
  it('states how each authority was read, in the engine levels', () => {
    expect(rowEvidence(undefined)).toEqual({ level: 'not_read', controller: null });
    expect(rowEvidence(null)).toEqual({ level: 'verified', controller: null });
    expect(rowEvidence(KEY)).toEqual({ level: 'verified', controller: null });
    expect(rowEvidence(MULTISIG)).toEqual({ level: 'verified', controller: null });
    expect(rowEvidence(PDA_MS)).toEqual({ level: 'verified', controller: null });
    expect(rowEvidence(PDA)).toEqual({ level: 'verified', controller: 'not_identified' });
  });
});

describe('authorityAxes', () => {
  const VERIFIED: RowEvidence = { level: 'verified', controller: null };
  const TABLE: [string, Authority | undefined, ReturnType<typeof authorityAxes>][] = [
    ['undefined', undefined, { tone: 'muted', control: 'not_identified', quantum: 'not_read', evidence: { level: 'not_read', controller: null } }],
    ['null', null, { tone: 'good', control: 'revoked', quantum: 'none', evidence: VERIFIED }],
    ['lone key', KEY, { tone: 'bad', control: 'single_key', quantum: 'key', evidence: VERIFIED }],
    ['1-of-2', ONE_OF_TWO, { tone: 'bad', control: 'multisig', counts: { m: 1, n: 2 }, quantum: 'multisig_one', keys: 1, evidence: VERIFIED }],
    ['one key in both slots', REPEATED, { tone: 'bad', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'multisig_one', keys: 1, evidence: VERIFIED }],
    ['2-of-4', MULTISIG, { tone: 'warn', control: 'multisig', counts: { m: 2, n: 4 }, quantum: 'multisig', keys: 2, evidence: VERIFIED }],
    ['pda-kind multisig', PDA_MS, { tone: 'warn', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'multisig_pda', evidence: VERIFIED }],
    ['PDA', PDA, { tone: 'warn', control: 'program', quantum: 'pda', evidence: { level: 'verified', controller: 'not_identified' } }],
  ];
  for (const [name, a, want] of TABLE) {
    it(`${name}: ${want.control}, ${want.quantum}, with the badge tone`, () => {
      expect(authorityAxes(a)).toEqual(want);
      expect(authorityAxes(a).tone).toBe(authorityBadge(a)[0]);
    });
  }
});

describe('rowsAxes', () => {
  const PROGRAM_DATA_NONE = [row('rowUpgradeAuthority', null)];
  type Want = ReturnType<typeof axesOf>;
  const w = (tone: Tone, control: Want['control'], quantum: Want['quantum'], basisRow: number | null, decidingRow: number | null, extra: Partial<Want> = {}): Want =>
    ({ tone, control, quantum, basisRow, decidingRow, counts: undefined, keys: undefined, ...extra });
  const TABLE: [string, ControlRow[], Want][] = [
    ['[KEY]', critical(KEY), w('bad', 'single_key', 'key', 0, null)],
    ['[ONE_OF_TWO]', critical(ONE_OF_TWO), w('bad', 'multisig', 'multisig_one', 0, null, { counts: { m: 1, n: 2 }, keys: 1 })],
    ['[REPEATED]', critical(REPEATED), w('bad', 'multisig', 'multisig_one', 0, null, { counts: { m: 2, n: 3 }, keys: 1 })],
    ['[MULTISIG]', critical(MULTISIG), w('warn', 'multisig', 'multisig', 0, null, { counts: { m: 2, n: 4 }, keys: 2 })],
    ['[PDA, null]', critical(PDA, null), w('warn', 'program', 'pda', 0, null)],
    ['[MULTISIG, KEY]', critical(MULTISIG, KEY), w('bad', 'single_key', 'key', 1, 1)],
    ['[MULTISIG, MULTISIG]', critical(MULTISIG, MULTISIG), w('warn', 'multisig', 'multisig', 0, 0, { counts: { m: 2, n: 4 }, keys: 2 })],
    ['[PDA, MULTISIG]', critical(PDA, MULTISIG), w('warn', 'multisig', 'multisig', 1, 1, { counts: { m: 2, n: 4 }, keys: 2 })],
    ['[PDA, PDA]', critical(PDA, PDA), w('warn', 'program', 'pda', 0, 0)],
    ['[ONE_OF_TWO, KEY] (tie: first listed)', critical(ONE_OF_TWO, KEY), w('bad', 'multisig', 'multisig_one', 0, 0, { counts: { m: 1, n: 2 }, keys: 1 })],
    ['[PDA_MS]', critical(PDA_MS), w('warn', 'multisig', 'multisig_pda', 0, null, { counts: { m: 2, n: 3 } })],
    ['[PDA_MS, PDA]', critical(PDA_MS, PDA), w('warn', 'multisig', 'multisig_pda', 0, 0, { counts: { m: 2, n: 3 } })],
    ['[null, null] + non-critical KEY', [...critical(null, null), row('rowMetadataUpdate', KEY, false)], w('info', 'no_critical', 'other_rows', null, null)],
    ['[null, null]', critical(null, null), w('good', 'revoked', 'none', null, null)],
    ['ProgramData [null]', PROGRAM_DATA_NONE, w('good', 'no_upgrade_key', 'none', null, null)],
    ['[undefined, null]', critical(undefined, null), w('muted', 'not_identified', 'not_read', 0, null)],
    ['[undefined, KEY]', critical(undefined, KEY), w('bad', 'single_key', 'key', 1, null)],
    ['[undefined, MULTISIG]', critical(undefined, MULTISIG), w('muted', 'not_identified', 'not_read', 0, null)],
    ['[KEY, undefined, MULTISIG]', critical(KEY, undefined, MULTISIG), w('bad', 'single_key', 'key', 0, 0)],
  ];
  for (const [name, rows, want] of TABLE) {
    it(name, () => expect(axesOf(rowsAxes(rows))).toEqual(want));
  }

  it('takes the evidence of the authority that sets the header, and the Today line over every authority', () => {
    expect(rowsAxes(critical(PDA, null)).evidence).toEqual({ level: 'verified', controller: 'not_identified' });
    expect(rowsAxes(critical(undefined, MULTISIG)).evidence).toEqual({ level: 'not_read', controller: null });
    expect(rowsAxes(critical(null, null)).evidence).toEqual({ level: 'verified', controller: null });
    expect(rowsAxes(critical(MULTISIG, null)).today).toBe('todayMultisig');
    expect(rowsAxes([...critical(PDA, null), row('rowMetadataUpdate', KEY, false)]).today).toBe('todayKey');
    expect(rowsAxes(critical(PDA, null)).today).toBeNull();
  });

  it('marks no row when one critical authority holds a key', () => {
    expect(decidingRow([row('rowMintAuthority', ONE_OF_TWO)])).toBeNull();
    expect(decidingRow([row('rowMintAuthority', PDA), row('rowFreezeAuthority', null)])).toBeNull();
    expect(decidingRow(critical(MULTISIG, KEY))).toBe(1);
  });
});

describe('programAxes, accountAxes and walletAxes', () => {
  const VERIFIED = { level: 'verified', controller: null };
  const pick = (v: CardVerdict & { body?: string }) => ({ tone: v.tone, control: v.control, quantum: v.quantum, evidence: v.evidence, body: v.body, today: v.today });

  it('reads each program state', () => {
    expect(pick(programAxes(undefined))).toEqual({ tone: 'muted', control: 'not_identified', quantum: 'not_read', evidence: { level: 'not_read', controller: null }, body: 'upgradeUnknown', today: null });
    expect(pick(programAxes('closed'))).toEqual({ tone: 'muted', control: 'closed', quantum: 'none', evidence: VERIFIED, body: 'programClosed', today: null });
    expect(pick(programAxes('builtin'))).toEqual({ tone: 'good', control: 'builtin', quantum: 'none', evidence: VERIFIED, body: 'programBuiltin', today: null });
    expect(pick(programAxes(null))).toEqual({ tone: 'good', control: 'no_upgrade_key', quantum: 'none', evidence: VERIFIED, body: 'upgradeNone', today: null });
    expect(pick(programAxes(KEY))).toEqual({ tone: 'bad', control: 'single_key', quantum: 'key', evidence: VERIFIED, body: 'upgradeExposed', today: 'todayKey' });
    expect(pick(programAxes(PDA))).toEqual({ tone: 'warn', control: 'program', quantum: 'pda', evidence: { level: 'verified', controller: 'not_identified' }, body: 'upgradePda', today: null });
    for (const c of [undefined, 'closed', 'builtin', null, KEY, PDA] as ProgramControl[]) {
      expect(programAxes(c).basisRow).toBeNull();
      expect(programAxes(c).decidingRow).toBeNull();
    }
  });

  it('calls a program-owned account program-controlled, with the quantum line of its owner program', () => {
    const TABLE: [ProgramControl, Tone, string, string | null][] = [
      [undefined, 'muted', 'owner_not_read', null],
      [KEY, 'bad', 'owner_key', 'todayKey'],
      [PDA, 'info', 'owner_pda', null],
      [null, 'info', 'owner_none', null],
      ['builtin', 'info', 'owner_none', null],
      ['closed', 'info', 'owner_none', null],
    ];
    for (const [owner, tone, quantum, today] of TABLE) {
      const v = accountAxes(owner);
      expect({ tone: v.tone, control: v.control, quantum: v.quantum, today: v.today, evidence: v.evidence }).toEqual({ tone, control: 'program', quantum, today, evidence: VERIFIED });
      expect([v.basisRow, v.decidingRow]).toEqual([null, null]);
    }
  });

  it('calls a wallet single-key controlled or program-controlled', () => {
    expect(pick(walletAxes('exposed'))).toEqual({ tone: 'bad', control: 'single_key', quantum: 'key', evidence: VERIFIED, body: undefined, today: 'todayKey' });
    expect(pick(walletAxes('pda'))).toEqual({ tone: 'warn', control: 'program', quantum: 'pda', evidence: { level: 'verified', controller: 'not_identified' }, body: undefined, today: null });
  });

  it('dispatches on the result kind', () => {
    expect(verdictOf(walletReport('exposed', 1)).control).toBe('single_key');
    expect(verdictOf(programReport(null)).control).toBe('no_upgrade_key');
    expect(verdictOf(mintReport(critical(KEY, null))).control).toBe('single_key');
    expect(verdictOf(accountReport(PDA)).quantum).toBe('owner_pda');
  });
});

/** The pre-v2 rowsVerdict tone rule, copied here so the axes are held to it on every card without an unread row. */
function oracleTone(rows: ControlRow[]): Tone {
  const needed = ({ m, signers }: Multisig) => {
    const slots = new Map<string, number>();
    for (const s of signers) if (s.kind === 'exposed') slots.set(s.address, (slots.get(s.address) ?? 0) + 1);
    let filled = 0;
    let keys = 0;
    for (const n of [...slots.values()].sort((x, y) => y - x)) {
      if (filled >= m) break;
      filled += n;
      keys++;
    }
    return keys;
  };
  const oneKey = (a: Authority | undefined) => a?.kind === 'exposed' && (!a.multisig || needed(a.multisig) === 1);
  const crit = rows.filter((r) => r.critical).map((r) => r.authority);
  if (crit.some(oneKey)) return 'bad';
  if (crit.some((a) => a?.kind === 'exposed')) return 'warn';
  if (crit.some((a) => a?.kind === 'pda')) return 'warn';
  if (rows.some((r) => r.authority)) return 'info';
  return 'good';
}

const QUANTUM_VALUES = ['key', 'multisig_one', 'multisig', 'multisig_pda', 'pda', 'none', 'other_rows', 'not_read', 'owner_key', 'owner_pda', 'owner_none', 'owner_not_read'];

describe('R11: the row that sets the verdict, over every card', () => {
  it('holds on all 6,561 mint cards of nine authorities in mint, freeze, permanent delegate and metadata rows', () => {
    const POOL: (Authority | undefined)[] = [KEY, OTHER_KEY, MULTISIG, ONE_OF_TWO, REPEATED, PDA, PDA_MS, null, undefined];
    const LABELS: ControlRow['label'][] = ['rowMintAuthority', 'rowFreezeAuthority', 'rowPermanentDelegate', 'rowMetadataUpdate'];
    const failures: string[] = [];
    const quantum = new Set<string>();
    let cards = 0;
    for (const a of POOL) for (const b of POOL) for (const c of POOL) for (const d of POOL) {
      cards++;
      const rows = [a, b, c, d].map((x, i) => row(LABELS[i], x, i < 3));
      const v = rowsAxes(rows);
      const name = JSON.stringify([a, b, c, d].map((x) => (x === undefined ? 'undefined' : x === null ? null : x.multisig ? `${x.kind}-ms${x.multisig.m}/${x.multisig.signers.length}` : `${x.kind}:${x.address.slice(0, 4)}`)));
      const fail = (what: string) => failures.push(`${name}: ${what}`);
      quantum.add(v.quantum);
      if (v.decidingRow !== null) {
        const at = v.decidingRow;
        if (!rows[at].critical) fail('marks a row that is not critical');
        if (at !== v.basisRow) fail('marks a row other than the one the header describes');
        if (authorityBadge(rows[at].authority)[0] !== v.tone) fail('header tone differs from the marked row badge');
        if (authorityAxes(rows[at].authority).control !== v.control) fail('header control differs from the marked row');
      }
      if (rows.filter((r) => r.critical && r.authority).length < 2 && v.decidingRow !== null) fail('marks a row with fewer than two critical authorities');
      if (!rows.some((r) => r.authority === undefined) && v.tone !== oracleTone(rows)) fail(`tone ${v.tone}, pre-v2 rule ${oracleTone(rows)}`);
      if (rows.some((r) => r.critical && r.authority === undefined) && ['revoked', 'no_upgrade_key', 'no_critical'].includes(v.control)) fail(`claims ${v.control} with an unread critical row`);
      const lines = actionPlan(mintReport(rows)).lines;
      if (lines.includes('multisig') && !lines.includes('migrationOrder')) fail('multisig line without the migration order line');
    }
    expect(cards).toBe(6561);
    expect(failures.slice(0, 5)).toEqual([]);
    for (const q of quantum) expect(QUANTUM_VALUES, q).toContain(q);
  });

  it('never produces a post-quantum value', () => {
    const produced = [
      ...[undefined, 'closed', 'builtin', null, KEY, PDA].map((c) => programAxes(c as ProgramControl).quantum),
      ...[undefined, 'closed', 'builtin', null, KEY, PDA].map((c) => accountAxes(c as ProgramControl).quantum),
      walletAxes('exposed').quantum,
      walletAxes('pda').quantum,
    ];
    for (const q of [...produced, ...QUANTUM_VALUES]) expect(q).not.toMatch(/post|pq|quantum_(safe|proof|resistant)/i);
    for (const q of produced) expect(QUANTUM_VALUES).toContain(q);
  });
});

describe('holds', () => {
  it('reads what the address holds, with no thresholds', () => {
    expect(holds(walletReport('exposed', 0))).toBe('none');
    expect(holds(walletReport('exposed', 0, 0, false))).toBe('unknown');
    expect(holds(walletReport('exposed', 0.5))).toBe('some');
    expect(holds(walletReport('exposed', 0, 2))).toBe('some');
    expect(holds(tokenAccountReport(KEY, 0))).toBe('none');
    expect(holds(tokenAccountReport(KEY, 3))).toBe('some');
    expect(holds(tokenAccountReport(KEY, null))).toBe('some');
    expect(holds(stakeReport(KEY, 0))).toBe('none');
    expect(holds(stakeReport(KEY, 2))).toBe('some');
    expect(holds(mintReport(critical(KEY, null)))).toBe('unknown');
    expect(holds(programReport(KEY))).toBe('unknown');
  });
});

describe('actionPlan', () => {
  const plan = (priority: ActionPlan['priority'], lines: ActionPlan['lines'], audience: ActionPlan['audience'], walletCalm = false): ActionPlan => ({ priority, walletCalm, lines, audience });
  const TABLE: [string, SolanaReport, ActionPlan][] = [
    ['Mint [KEY, null]', mintReport(critical(KEY, null)), plan('step', ['multisig', 'migrationOrder'], 'team')],
    ['Mint [ONE_OF_TWO, KEY]', mintReport(critical(ONE_OF_TWO, KEY)), plan('step', ['multisig', 'threshold', 'migrationOrder'], 'team')],
    ['Mint [MULTISIG, null]', mintReport(critical(MULTISIG, null)), plan('plan', ['migrationOrder'], 'team')],
    ['Mint [PDA, PDA_MS]', mintReport(critical(PDA, PDA_MS)), plan('plan', ['controller', 'migrationOrder'], 'team')],
    ['Mint [null, null] + non-critical KEY', mintReport([...critical(null, null), row('rowMetadataUpdate', KEY, false)]), plan('none', [], 'team')],
    ['Mint [undefined, null]', mintReport(critical(undefined, null)), plan('none', ['retry'], 'team')],
    ['Program KEY', programReport(KEY), plan('step', ['multisig', 'migrationOrder'], 'team')],
    ['Program PDA', programReport(PDA), plan('plan', ['controller', 'migrationOrder'], 'team')],
    ['Program null', programReport(null), plan('plan', ['programState'], 'team')],
    ['Program builtin', programReport('builtin'), plan('none', [], 'team')],
    ['Program closed', programReport('closed'), plan('none', [], 'team')],
    ['Program not read', programReport(undefined), plan('none', ['retry'], 'team')],
    ['Account owner KEY', accountReport(KEY), plan('step', ['multisig', 'migrationOrder'], 'team')],
    ['Account owner null', accountReport(null), plan('plan', ['programState'], 'team')],
    ['Account owner builtin', accountReport('builtin'), plan('plan', ['programState'], 'team')],
    ['Account owner closed', accountReport('closed'), plan('none', [], 'team')],
    ['Account owner undefined', accountReport(undefined), plan('none', ['retry'], 'team')],
    ['Wallet exposed, holds some', walletReport('exposed', 1), plan('plan', ['walletPlan', 'walletWatch'], 'holder', true)],
    ['Wallet exposed, holds unknown', walletReport('exposed', 0, 0, false), plan('plan', ['walletPlan', 'walletWatch'], 'holder', true)],
    ['Wallet exposed, holds none', walletReport('exposed', 0), plan('none', [], 'holder')],
    ['Wallet pda, holds some', walletReport('pda', 1), plan('plan', ['controller', 'migrationOrder'], 'holder')],
    ['Token account owner KEY, balance > 0', tokenAccountReport(KEY, 3), plan('plan', ['walletPlan', 'walletWatch'], 'holder')],
    ['Token account, balance 0', tokenAccountReport(KEY, 0), plan('none', [], 'holder')],
    ['Token account owner not read', tokenAccountReport(undefined, 3), plan('none', ['retry'], 'holder')],
    ['Stake withdrawer KEY', stakeReport(KEY, 2), plan('plan', ['walletPlan', 'walletWatch'], 'holder')],
    ['Stake withdrawer revoked', stakeReport(null, 2), plan('none', [], 'holder')],
  ];
  for (const [name, report, want] of TABLE) {
    it(name, () => expect(actionPlan(report)).toEqual(want));
  }

  it('takes the verdict it is given', () => {
    const report = mintReport(critical(KEY, null));
    expect(actionPlan(report, verdictOf(report))).toEqual(actionPlan(report));
  });

  it('never suggests a multisig without the migration order, over every card kind', () => {
    for (const [name, report] of TABLE) {
      const { lines } = actionPlan(report);
      if (lines.includes('multisig')) expect(lines, name).toContain('migrationOrder');
    }
  });
});

describe('coverageNotes', () => {
  const TABLE: [string, SolanaReport, CoverageId[]][] = [
    ['exposed wallet', walletReport('exposed', 1), ['custody']],
    ['PDA wallet', walletReport('pda', 1), ['pdaNotIdentified', 'codeCheckBound']],
    ['program with an upgrade key', programReport(KEY), ['notChecked', 'custody', 'codeCheckBound']],
    ['program upgraded through a PDA', programReport(PDA), ['pdaNotIdentified', 'notChecked', 'codeCheckBound']],
    ['immutable program', programReport(null), ['notChecked']],
    ['builtin program', programReport('builtin'), ['notChecked']],
    ['closed program', programReport('closed'), []],
    ['program not read', programReport(undefined), ['notChecked']],
    ['account, owner upgrade key', accountReport(KEY), ['notChecked', 'custody', 'codeCheckBound']],
    ['account, immutable owner', accountReport(null), ['notChecked']],
    ['account, owner not read', accountReport(undefined), ['notChecked']],
    ['revoked-only mint', mintReport(critical(null, null)), ['metadata']],
    ['revoked mint with a metadata extension', mintReport([...critical(null, null), row('rowMetadataUpdate', null, false)]), []],
    ['single-key-only mint', mintReport(critical(KEY, null)), ['metadata', 'custody']],
    ['mint with a metadata key only', mintReport([...critical(null, null), row('rowMetadataUpdate', KEY, false)]), ['custody']],
    ['mint behind a pda-kind multisig', mintReport(critical(PDA_MS, null)), ['pdaNotIdentified', 'metadata', 'custody', 'codeCheckBound']],
    ['mint behind a 2-of-4 with PDA signers', mintReport(critical(MULTISIG, null)), ['pdaNotIdentified', 'metadata', 'custody', 'codeCheckBound']],
    ['token account', tokenAccountReport(KEY, 3), ['tokenAccountMint', 'custody']],
    ['ProgramData with an upgrade key', programDataReport(KEY), ['custody', 'codeCheckBound']],
    ['ProgramData without one', programDataReport(null), []],
    ['ProgramData not read', programDataReport(undefined), []],
    ['buffer with a key', bufferReport(KEY), ['custody']],
    ['stake', stakeReport(KEY, 1), ['custody']],
  ];
  for (const [name, report, want] of TABLE) {
    it(name, () => expect(coverageNotes(report)).toEqual(want));
  }
});

describe('word maps', () => {
  it('labels every control class, and none as time-locked or DAO-controlled until the census-engine slice', () => {
    const labels = Object.values(CONTROL_LABEL);
    expect(labels).not.toContain('ctlTimeLocked');
    expect(labels).not.toContain('ctlDao');
    expect(new Set(labels).size).toBe(labels.length);
    expect(t(CONTROL_LABEL.multisig, { m: 2, n: 3 })).toBe('2-of-3 multisig');
    expect(t(CONTROL_LABEL.no_upgrade_key)).toBe('No upgrade key');
  });

  it('words every quantum class without a post-quantum claim', () => {
    expect(Object.keys(QUANTUM_LINE).sort()).toEqual([...QUANTUM_VALUES].sort());
    for (const key of Object.values(QUANTUM_LINE)) expect(t(key, { k: 2 }), key).not.toMatch(/post-quantum|quantum[- ](safe|proof|resistant)/i);
  });

  it('uses the engine words for the evidence levels, and words every priority, action and coverage note', () => {
    expect(Object.values(EVIDENCE_LABEL).map((k) => t(k))).toEqual(['verified on-chain', 'inferred from history', 'not identified', 'not read']);
    expect(Object.keys(PRIORITY_LINE)).toEqual(['step', 'plan', 'none']);
    expect(ACTION_LINE.walletWatch).toBe('helpSolWatch');
    expect(Object.keys(ACTION_LINE)).toHaveLength(8);
    expect(COVERAGE_LINE.custody).toBe('custodyNotChecked');
    expect(COVERAGE_LINE.codeCheckBound).toBe('codeCheckBound');
  });
});

describe('sourceParts', () => {
  const at = Date.UTC(2026, 10, 23, 14, 5, 59);
  const line = (read: Partial<ReadInfo>) => sourceParts({ ...READ, at, ...read }).map((p) => p.text).join(' · ');

  it('states the slot read at, or the range of slots', () => {
    expect(line({ slots: { min: 466_443_963n, max: 466_443_963n } })).toContain('slot 466,443,963');
    expect(line({ slots: { min: 1n, max: 3n } })).toContain('slots 1 to 3');
  });

  it('gives the device time in UTC, with its ISO form for the time element', () => {
    const time = sourceParts({ ...READ, at }).find((p) => p.dateTime);
    expect(time).toEqual({ text: '2026-11-23 14:05 UTC', dateTime: '2026-11-23T14:05:59.000Z' });
  });

  it('names what Jupiter supplied, if anything', () => {
    expect(line({ jupiter: 'none' })).not.toMatch(/Jupiter/);
    expect(line({ jupiter: 'prices' })).toMatch(/ · prices from Jupiter$/);
    expect(line({ jupiter: 'holdings' })).toMatch(/ · token balances and prices from Jupiter$/);
    expect(line({ jupiter: 'balances' })).toMatch(/ · token balances from Jupiter$/);
  });

  it('names the RPC by its host only, and leaves it out when the host is not known', () => {
    expect(line({ rpcHost: null })).not.toMatch(/RPC/);
    expect(line({ rpcHost: 'mainnet.helius-rpc.com' })).toContain('RPC: mainnet.helius-rpc.com');
  });

  it('writes the whole line', () => {
    expect(line({ slots: { min: 466_443_963n, max: 466_443_963n }, rpcHost: 'solana-rpc.publicnode.com', jupiter: 'prices' })).toBe(
      'Read-only · Solana mainnet · slot 466,443,963 · 2026-11-23 14:05 UTC · RPC: solana-rpc.publicnode.com · prices from Jupiter',
    );
  });
});