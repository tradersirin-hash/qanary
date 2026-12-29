import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { Authority, Controller, ControllerGap, ControlRow, KeyKind, Member, MemberKind, Multisig, ProgramControl, ReadInfo, SolanaReport } from '../lib/solana';
import type { Tone } from './ui';
import { t } from '../copy';
import { SCAN_LIMITS } from '../lib/authority/index.mjs';
import {
  accountAxes,
  ACTION_LINE,
  actionPlan,
  authorityAxes,
  authorityBadge,
  authorityCounts,
  CONTROL_LABEL,
  controlBadge,
  controlEvidence,
  COVERAGE_LINE,
  coverageNotes,
  decidingRow,
  EVIDENCE_LABEL,
  GAP_KEYS,
  gapLine,
  LOOKUP_LIMITS,
  holds,
  keysToAct,
  PARTIAL_PRIORITY_LINE,
  PRIORITY_LINE,
  priorityLine,
  programAxes,
  QUANTUM_LINE,
  QUANTUM_WORD,
  rowEvidence,
  rowsAxes,
  sourceParts,
  TIME_LOCK_LINE,
  timeLockLine,
  timeLockOf,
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

// Controllers the lookup identified (census-engine slice). memberKeys is what the engine's memberKeysToAct gives for
// the members listed.
const addr = (s: string) => s as Address;
/** A member with permission flags: 1 propose, 2 vote, 4 execute. */
const member = (n: number, kind: MemberKind = 'exposed', flags = 7): Member => ({
  address: addr(`Member${n}${kind}`), kind, initiate: (flags & 1) !== 0, vote: (flags & 2) !== 0, execute: (flags & 4) !== 0,
});
const members = (n: number) => Array.from({ length: n }, (_, i) => member(i));
const ACCOUNT = { source: 'account' } as const;
const SQUADS_V4 = addr('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf');
const v4 = (threshold: number, list: Member[], memberKeys: number | null, extra: Partial<Extract<Controller, { type: 'squads_v4' | 'squads_v3' | 'coral' }>> = {}): Controller => ({
  type: 'squads_v4', program: SQUADS_V4, multisig: addr('6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM'), role: 'vault', index: 0, threshold, members: list, memberKeys,
  timeLockSeconds: 0, configAuthority: null, found: ACCOUNT, ...extra,
});
/** A program-derived authority with the controller the lookup identified. */
const behind = (controller: Controller, address = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW'): Authority => ({ address: addr(address), kind: 'pda', controller });

/** 6hhB…: 5 of 10, a 24 h time lock, no config authority; found in a transaction. */
const V4_TL = behind(v4(5, members(10), 5, { timeLockSeconds: 86_400, found: { source: 'transaction', signature: 'sig0' } }));
/** The same controller, found through the list of known controllers. */
const V4_KNOWN = behind({ ...V4_TL!.controller!, found: { source: 'known' } });
const V4_2OF3 = behind(v4(2, members(3), 2));
const V4_1OF2 = behind(v4(1, members(2), 1));
const V4_CFG_KEY = behind(v4(3, members(5), 3, { configAuthority: { address: KEY!.address, kind: 'exposed' } }));
const V4_CFG_PDA = behind(v4(2, members(3), 2, { configAuthority: { address: PDA!.address, kind: 'pda' } }));
const V4_PDA_MEMBERS = behind(v4(2, [member(1), member(2, 'pda'), member(3, 'pda')], null));
/** Threshold 1: one member votes only, another proposes and executes, so two keys act. */
const V4_ROLES = behind(v4(1, [member(1, 'exposed', 2), member(2, 'exposed', 5)], 2));
/** BnD5…: a Squads v3 4 of 6, here as its authority 1. */
const V3 = behind(
  { type: 'squads_v3', program: addr('SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu'), multisig: addr('BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ'), role: 'authority', index: 1, threshold: 4, members: members(6), memberKeys: 4, timeLockSeconds: null, configAuthority: null, found: ACCOUNT },
  'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz',
);
/** magr…: a Coral 6 of 13, as its signer. */
const CORAL = behind(
  { type: 'coral', program: addr('msigmtwzgXJHj2ext4XJjCDmpbcMuufFb5cHuwg6Xdt'), multisig: addr('magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed'), role: 'signer', index: null, threshold: 6, members: members(13), memberKeys: 6, timeLockSeconds: null, configAuthority: null, found: ACCOUNT },
  '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp',
);
/** The native treasury of governance 6rFU…. */
const DAO = behind(
  { type: 'governance', program: addr('GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf'), governance: addr('6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF'), role: 'treasury', realm: addr('Realm'), listed: false, found: ACCOUNT },
  'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n',
);
/** Jito4…'s withdraw authority; its manager and staker are program-derived addresses. */
const POOL = behind(
  {
    type: 'stake_pool', program: addr('SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy'), pool: addr('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'), role: 'withdraw_authority',
    manager: { address: addr('Manager'), kind: 'pda' }, staker: { address: addr('Staker'), kind: 'pda' }, poolMint: addr('J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'),
    poolMintMatches: null, mintAuthorityMatches: null, found: ACCOUNT,
  },
  '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS',
);
/** An address that a native post-quantum key signed as. */
const PQ_KEY = behind({ type: 'pq_key', role: 'key', scheme: 'ML-DSA-44', found: { source: 'transaction', signature: 'sig0' } }, 'E5viCxsRDRcgo5dZZN9YrHFATrLqxW6ssiJSFAbtEyUU');
const NID_HISTORY: Authority = { ...PDA!, gap: { code: 'no_history', floor: { slot: 469_318_960, time: 1_794_661_086_000, full: false } } };
const NID_V4: Authority = { ...PDA!, gap: { code: 'v4_multisig_account' } };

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

const QUANTUM_VALUES = [
  'key', 'multisig_one', 'multisig', 'multisig_pda', 'members_one', 'members', 'members_pda', 'config_key', 'config_pda', 'dao', 'pda', 'none', 'other_rows',
  'not_read', 'owner_key', 'owner_members', 'owner_dao', 'owner_pda', 'owner_none', 'owner_not_read',
];
/** The values that name a post-quantum key: only an address one signed as has them. */
const PQ_VALUES = ['pq_key', 'owner_pq_key'];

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

  it('gives a post-quantum value to an address that such a key signed as, and to nothing else', () => {
    expect([programAxes(PQ_KEY).quantum, accountAxes(PQ_KEY).quantum, walletAxes('pda', PQ_KEY!.controller).quantum, rowsAxes([row('rowMintAuthority', PQ_KEY)]).quantum]).toEqual(['pq_key', 'owner_pq_key', 'pq_key', 'pq_key']);
    for (const a of [V4_TL, V4_1OF2, V4_CFG_PDA, V4_PDA_MEMBERS, V3, CORAL, DAO, POOL, NID_HISTORY, NID_V4])
      for (const q of [programAxes(a).quantum, accountAxes(a).quantum, walletAxes('pda', a!.controller).quantum]) expect(QUANTUM_VALUES).toContain(q);
  });

  it('never produces one from the key kinds alone', () => {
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

describe('a native post-quantum key as the authority', () => {
  const program: SolanaReport = { address: PQ_KEY!.address, read: READ, kind: 'program', control: PQ_KEY };
  const wallet: SolanaReport = {
    address: PQ_KEY!.address, read: READ, kind: 'wallet', key: 'pda', controller: PQ_KEY!.controller, sol: 1, tokens: [], tokensAvailable: true, pricesPartial: false, pricesFailed: false, symbolsFailed: false,
  };

  it('is one key, so the header says single-key, in the neutral tone', () => {
    expect(authorityBadge(PQ_KEY)).toEqual(['info', 'authPqKey']);
    expect(programAxes(PQ_KEY)).toMatchObject({ tone: 'info', control: 'single_key', evidence: { level: 'verified', controller: 'verified' }, body: 'upgradePqKey', today: null });
    expect(header(walletAxes('pda', PQ_KEY!.controller))).toEqual(['info', 'ctlSingleKey']);
    expect([keysToAct(PQ_KEY), timeLockOf(PQ_KEY)]).toEqual([null, null]);
  });

  it('never sets the verdict over a key that is quantum-exposed', () => {
    const v = rowsAxes([row('rowMintAuthority', PQ_KEY), row('rowFreezeAuthority', KEY)]);
    expect(v).toMatchObject({ quantum: 'key', decidingRow: 1, today: 'todayKey' });
  });

  it('leaves nothing to plan for the move to post-quantum keys', () => {
    expect(actionPlan(program)).toMatchObject({ priority: 'none', lines: [] });
    expect(actionPlan(wallet)).toMatchObject({ priority: 'none', lines: [] });
    expect(actionPlan({ ...program, control: KEY }).lines).toContain('migrationOrder');
  });

  it('says how it was found and that the way it is kept is not visible, and asks for no controller', () => {
    expect(coverageNotes(program)).toEqual(expect.arrayContaining(['history', 'custody', 'codeCheckBound']));
    for (const id of ['pdaNotIdentified', 'controllerProgram'] as const) expect(coverageNotes(program)).not.toContain(id);
    expect(coverageNotes(wallet)).toEqual(['history', 'custody']);
  });
});

describe('word maps', () => {
  it('labels every control class, time-locked and DAO-controlled included', () => {
    const labels = Object.values(CONTROL_LABEL);
    expect(labels).toContain('ctlTimeLocked');
    expect(labels).toContain('ctlDao');
    expect(t(CONTROL_LABEL.time_locked, { m: 5, n: 10 })).toBe('Time-locked 5-of-10 multisig');
    expect(t(CONTROL_LABEL.dao)).toBe('DAO-controlled');
    expect(new Set(labels).size).toBe(labels.length);
    expect(t(CONTROL_LABEL.multisig, { m: 2, n: 3 })).toBe('2-of-3 multisig');
    expect(t(CONTROL_LABEL.no_upgrade_key)).toBe('No upgrade key');
  });

  it('words every quantum class, and names a post-quantum key only where one signed', () => {
    expect(Object.keys(QUANTUM_LINE).sort()).toEqual([...QUANTUM_VALUES, ...PQ_VALUES].sort());
    for (const [value, key] of Object.entries(QUANTUM_LINE)) {
      expect(t(key, { k: 2 }), key).not.toMatch(/quantum[- ](safe|proof|resistant)/i);
      expect(/post-quantum/i.test(t(key, { k: 2 })), key).toBe(PQ_VALUES.includes(value));
      expect(QUANTUM_WORD[value as keyof typeof QUANTUM_WORD] === 'repPqKey', value).toBe(PQ_VALUES.includes(value));
    }
  });

  it('uses the engine words for the evidence levels, and words every priority, action and coverage note', () => {
    expect(Object.values(EVIDENCE_LABEL).map((k) => t(k))).toEqual(['verified on-chain', 'inferred from history', 'not identified', 'not read']);
    expect(Object.keys(PRIORITY_LINE)).toEqual(['step', 'plan', 'none']);
    expect(ACTION_LINE.walletWatch).toBe('helpSolWatch');
    expect(Object.keys(ACTION_LINE)).toHaveLength(12);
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

  it('counts the transactions the controller lookup read, after the RPC host', () => {
    expect(line({ transactions: 3, jupiter: 'prices' })).toMatch(/ · RPC: solana-rpc\.publicnode\.com · 3 transactions read · prices from Jupiter$/);
    expect(line({ transactions: 1 })).toMatch(/ · 1 transaction read$/);
    expect(line({ transactions: 0 })).not.toMatch(/transaction/);
    expect(line({})).not.toMatch(/transaction/);
  });

  it('writes the whole line', () => {
    expect(line({ slots: { min: 466_443_963n, max: 466_443_963n }, rpcHost: 'solana-rpc.publicnode.com', jupiter: 'prices' })).toBe(
      'Read-only · Solana mainnet · slot 466,443,963 · 2026-11-23 14:05 UTC · RPC: solana-rpc.publicnode.com · prices from Jupiter',
    );
  });
});
// The census-engine slice: controllers behind program-derived authorities.

/** A program-derived wallet whose controller the lookup identified. */
const walletBehind = (a: Authority, sol = 1) => ({ ...walletReport('pda', sol), controller: a!.controller! }) as SolanaReport;
const VERIFIED_CONTROLLER: RowEvidence = { level: 'verified', controller: 'verified' };

describe('controllers: one authority', () => {
  type Want = { tone: Tone; control: string; counts?: { m: number; n: number }; quantum: string; keys?: number };
  const TABLE: [string, Authority, Want, number | null][] = [
    ['config authority an Ed25519 key', V4_CFG_KEY, { tone: 'bad', control: 'multisig', counts: { m: 3, n: 5 }, quantum: 'config_key' }, 1],
    ['one member acts alone', V4_1OF2, { tone: 'bad', control: 'multisig', counts: { m: 1, n: 2 }, quantum: 'members_one', keys: 1 }, 1],
    ['config authority program-derived', V4_CFG_PDA, { tone: 'warn', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'config_pda' }, null],
    ['members cannot act alone', V4_PDA_MEMBERS, { tone: 'warn', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'members_pda' }, null],
    ['2 of 3, no time lock', V4_2OF3, { tone: 'warn', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'members', keys: 2 }, 2],
    ['5 of 10, time-locked', V4_TL, { tone: 'warn', control: 'time_locked', counts: { m: 5, n: 10 }, quantum: 'members', keys: 5 }, 5],
    ['threshold 1, voter and executor apart', V4_ROLES, { tone: 'warn', control: 'multisig', counts: { m: 1, n: 1 }, quantum: 'members', keys: 2 }, 2],
    ['Squads v3', V3, { tone: 'warn', control: 'multisig', counts: { m: 4, n: 6 }, quantum: 'members', keys: 4 }, 4],
    ['Coral', CORAL, { tone: 'warn', control: 'multisig', counts: { m: 6, n: 13 }, quantum: 'members', keys: 6 }, 6],
    ['DAO', DAO, { tone: 'warn', control: 'dao', quantum: 'dao' }, null],
    ['stake pool', POOL, { tone: 'warn', control: 'program', quantum: 'pda' }, null],
  ];
  for (const [name, a, want, keys] of TABLE) {
    it(`${name}: ${want.control}, ${want.quantum}`, () => {
      const v = authorityAxes(a);
      expect({ tone: v.tone, control: v.control, counts: v.counts, quantum: v.quantum, keys: v.keys }).toEqual(want);
      expect(v.evidence).toEqual(VERIFIED_CONTROLLER);
      expect(v.tone).toBe(authorityBadge(a)[0]);
      expect(keysToAct(a)).toBe(keys);
      expect(rowEvidence(a)).toEqual(VERIFIED_CONTROLLER);
    });
  }

  it('checks the controller before the key kind: a Coral multisig account is on the curve', () => {
    const coralAccount: Authority = { ...CORAL!, address: addr('magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed'), kind: 'exposed' };
    expect(keysToAct(coralAccount)).toBe(6);
    expect(authorityBadge(coralAccount)).toEqual(['warn', 'authCoral']);
    expect(authorityAxes(coralAccount).control).toBe('multisig');
    expect(todayNote([coralAccount])).toBe('todayMultisig');
    expect(actionPlan(mintReport(critical(coralAccount))).lines).toEqual(['timeLockV4', 'migrationOrder']);
  });

  it('keeps the axes of a program-derived address whose controller is not identified', () => {
    for (const a of [NID_HISTORY, NID_V4]) {
      expect(authorityAxes(a)).toEqual(authorityAxes(PDA));
      expect(rowEvidence(a)).toEqual({ level: 'verified', controller: 'not_identified' });
      expect(keysToAct(a)).toBeNull();
    }
  });

  it('badges each controller with its kind and threshold', () => {
    expect(authorityBadge(V4_TL)).toEqual(['warn', 'authV4Locked']);
    expect(authorityBadge(V4_2OF3)).toEqual(['warn', 'authV4']);
    expect(authorityBadge(V4_1OF2)).toEqual(['bad', 'authV4']);
    expect(authorityBadge(V4_CFG_KEY)).toEqual(['bad', 'authV4']);
    expect(authorityBadge(V3)).toEqual(['warn', 'authV3']);
    expect(authorityBadge(CORAL)).toEqual(['warn', 'authCoral']);
    expect(authorityBadge(DAO)).toEqual(['warn', 'authDao']);
    expect(authorityBadge(POOL)).toEqual(['warn', 'authStakePool']);
    expect(authorityCounts(V4_TL)).toEqual({ m: 5, n: 10 });
    expect(authorityCounts(V4_ROLES)).toEqual({ m: 1, n: 1 });
    expect(authorityCounts(MULTISIG)).toEqual({ m: 2, n: 4 });
    expect(authorityCounts(DAO)).toBeUndefined();
  });

  it('states each time lock, and none for a stake pool or an address without a controller', () => {
    expect(timeLockOf(V4_TL)).toEqual({ kind: 'waits', seconds: 86_400 });
    expect(timeLockOf(V4_2OF3)).toEqual({ kind: 'none' });
    expect(timeLockOf(V4_CFG_KEY)).toEqual({ kind: 'config', seconds: 0 });
    expect(timeLockOf(behind(v4(2, members(3), 2, { timeLockSeconds: 3600, configAuthority: { address: KEY!.address, kind: 'exposed' } })))).toEqual({ kind: 'config', seconds: 3600 });
    expect(timeLockOf(V3)).toEqual({ kind: 'none_type' });
    expect(timeLockOf(CORAL)).toEqual({ kind: 'none_type' });
    expect(timeLockOf(DAO)).toEqual({ kind: 'not_read' });
    for (const a of [POOL, NID_HISTORY, KEY, PDA, MULTISIG, null, undefined]) expect(timeLockOf(a)).toBeNull();
    expect(authorityAxes(V4_TL).timeLock).toEqual({ kind: 'waits', seconds: 86_400 });
    expect('timeLock' in authorityAxes(POOL)).toBe(false);
    expect('timeLock' in authorityAxes(KEY)).toBe(false);
  });

  it('words each time lock', () => {
    expect(t(...timeLockLine({ kind: 'waits', seconds: 86_400 }))).toBe('An approved transaction waits 24 h before it can run.');
    expect(timeLockLine({ kind: 'config', seconds: 3661 })).toEqual(['tlConfig', { duration: '1 h 1 min (3,661 s)' }]);
    expect(timeLockLine({ kind: 'config', seconds: 0 })).toEqual(['tlConfigNone']);
    expect(timeLockLine({ kind: 'none' })).toEqual(['tlNone']);
    expect(timeLockLine({ kind: 'none_type' })).toEqual(['tlNoneType']);
    expect(timeLockLine({ kind: 'not_read' })).toEqual(['tlNotRead']);
    expect(Object.values(TIME_LOCK_LINE).sort()).toEqual(['tlConfig', 'tlConfigNone', 'tlNone', 'tlNoneType', 'tlNotRead', 'tlWaits']);
  });

  it('says not exploitable today for members who can act, and nothing for a DAO or a stake pool', () => {
    expect(todayNote([V4_1OF2])).toBe('todayKey');
    expect(todayNote([V4_CFG_KEY])).toBe('todayKey');
    expect(todayNote([V4_TL, null])).toBe('todayMultisig');
    expect(todayNote([V4_CFG_PDA])).toBe('todayMultisig');
    expect(todayNote([V4_PDA_MEMBERS, DAO, POOL, NID_HISTORY])).toBeNull();
  });

  it('heads a program-derived wallet with its controller', () => {
    const v = walletAxes('pda', V4_TL!.controller);
    expect([v.tone, v.control, v.counts, v.quantum, v.keys, v.today]).toEqual(['warn', 'time_locked', { m: 5, n: 10 }, 'members', 5, 'todayMultisig']);
    expect(verdictOf(walletBehind(DAO)).control).toBe('dao');
    expect(verdictOf(walletBehind(V4_1OF2)).tone).toBe('bad');
    expect(walletAxes('pda')).toEqual(walletAxes('pda', undefined));
  });
});

describe('controllers: the owner program of a program-owned account', () => {
  type Want = { tone: Tone; quantum: string; keys?: number; today: string | null; timeLock?: unknown };
  const TABLE: [string, Authority, Want][] = [
    ['an Ed25519 upgrade key', KEY, { tone: 'bad', quantum: 'owner_key', today: 'todayKey' }],
    ['a program-derived address whose controller is not identified', NID_HISTORY, { tone: 'info', quantum: 'owner_pda', today: null }],
    ['a multisig one member can act for alone', V4_1OF2, { tone: 'bad', quantum: 'owner_key', today: 'todayKey', timeLock: { kind: 'none' } }],
    ['a multisig with an Ed25519 config authority', V4_CFG_KEY, { tone: 'bad', quantum: 'owner_key', today: 'todayKey', timeLock: { kind: 'config', seconds: 0 } }],
    ['a 2-of-3 multisig', V4_2OF3, { tone: 'info', quantum: 'owner_members', keys: 2, today: 'todayMultisig', timeLock: { kind: 'none' } }],
    ['a time-locked 5-of-10 multisig', V4_TL, { tone: 'info', quantum: 'owner_members', keys: 5, today: 'todayMultisig', timeLock: { kind: 'waits', seconds: 86_400 } }],
    ['a Squads v3 multisig', V3, { tone: 'info', quantum: 'owner_members', keys: 4, today: 'todayMultisig', timeLock: { kind: 'none_type' } }],
    ['a multisig whose members cannot act alone', V4_PDA_MEMBERS, { tone: 'info', quantum: 'owner_pda', today: null, timeLock: { kind: 'none' } }],
    ['a multisig with a program-derived config authority', V4_CFG_PDA, { tone: 'info', quantum: 'owner_pda', today: 'todayMultisig', timeLock: { kind: 'config', seconds: 0 } }],
    ['a DAO', DAO, { tone: 'info', quantum: 'owner_dao', today: null, timeLock: { kind: 'not_read' } }],
    ['a stake pool', POOL, { tone: 'info', quantum: 'owner_pda', today: null }],
  ];
  for (const [name, owner, want] of TABLE) {
    it(`upgraded through ${name}: ${want.tone}, ${want.quantum}`, () => {
      const v = accountAxes(owner);
      expect({ tone: v.tone, quantum: v.quantum, keys: v.keys, today: v.today, timeLock: v.timeLock }).toEqual({ keys: undefined, timeLock: undefined, ...want });
      expect([v.control, v.counts, v.basisRow, v.decidingRow]).toEqual(['program', undefined, null, null]);
      expect(v.evidence).toEqual({ level: 'verified', controller: null });
      // The header, the row's badge and the plan agree: red, and a step to take, exactly when one key can act.
      expect(v.tone === 'bad').toBe(keysToAct(owner) === 1);
      expect(controlBadge(owner)[0] === 'bad').toBe(v.tone === 'bad');
      expect(actionPlan(accountReport(owner)).priority === 'step').toBe(v.tone === 'bad');
      expect(verdictOf(accountReport(owner))).toEqual(v);
    });
  }
});

describe('controllers: a config authority no key can sign for', () => {
  // A small-order key other than all zeros: Squads v4 then needs its signature for every config change, which no key
  // can give, so the members, threshold and time lock can never change.
  const BURNED = { address: addr('BurnedConfigAuthority'), kind: 'burned' } as const;
  const FROZEN = behind(v4(2, members(3), 2, { configAuthority: BURNED }));
  const FROZEN_TL = behind(v4(2, members(3), 2, { timeLockSeconds: 3600, configAuthority: BURNED }));

  it('counts as no config authority for the header, the keys to act and the time lock', () => {
    expect(keysToAct(FROZEN)).toBe(2);
    expect(authorityAxes(FROZEN)).toMatchObject({ tone: 'warn', control: 'multisig', counts: { m: 2, n: 3 }, quantum: 'members', keys: 2, timeLock: { kind: 'none' } });
    expect(authorityAxes(FROZEN_TL)).toMatchObject({ tone: 'warn', control: 'time_locked', quantum: 'members', keys: 2, timeLock: { kind: 'waits', seconds: 3600 } });
    expect(authorityBadge(FROZEN_TL)).toEqual(['warn', 'authV4Locked']);
    expect(timeLockOf(FROZEN)).toEqual({ kind: 'none' });
    expect(todayNote([FROZEN])).toBe('todayMultisig');
    expect(rowsAxes(critical(FROZEN_TL, V4_2OF3)).control).toBe('time_locked');
  });

  it('suggests neither a time lock nor removing the config authority, since neither can change', () => {
    expect(actionPlan(mintReport(critical(FROZEN)))).toEqual({ priority: 'plan', walletCalm: false, lines: ['migrationOrder'], audience: 'team' });
    expect(actionPlan(walletBehind(FROZEN)).lines).toEqual(['migrationOrder', 'walletWatch']);
    expect(actionPlan(mintReport(critical(FROZEN, V4_2OF3))).lines).toEqual(['timeLock', 'migrationOrder']);
  });
});

describe('controllers: R11 over two critical rows', () => {
  type Want = [Tone, string, { m: number; n: number } | undefined, string, number | undefined, number | null, number | null];
  const TABLE: [string, (Authority | undefined)[], Want][] = [
    ['[V4_2OF3, KEY]', [V4_2OF3, KEY], ['bad', 'single_key', undefined, 'key', undefined, 1, 1]],
    ['[V4_TL, null]', [V4_TL, null], ['warn', 'time_locked', { m: 5, n: 10 }, 'members', 5, 0, null]],
    ['[PDA, V4_2OF3]', [PDA, V4_2OF3], ['warn', 'multisig', { m: 2, n: 3 }, 'members', 2, 1, 1]],
    ['[DAO, null]', [DAO, null], ['warn', 'dao', undefined, 'dao', undefined, 0, null]],
    ['[DAO, PDA]', [DAO, PDA], ['warn', 'dao', undefined, 'dao', undefined, 0, 0]],
    ['[POOL, null]', [POOL, null], ['warn', 'program', undefined, 'pda', undefined, 0, null]],
    ['[V4_CFG_KEY, V4_2OF3]', [V4_CFG_KEY, V4_2OF3], ['bad', 'multisig', { m: 3, n: 5 }, 'config_key', undefined, 0, 0]],
    ['[V4_CFG_PDA, KEY]', [V4_CFG_PDA, KEY], ['bad', 'single_key', undefined, 'key', undefined, 1, 1]],
    ['[V4_PDA_MEMBERS, V3]', [V4_PDA_MEMBERS, V3], ['warn', 'multisig', { m: 4, n: 6 }, 'members', 4, 1, 1]],
    ['[V4_ROLES, null]', [V4_ROLES, null], ['warn', 'multisig', { m: 1, n: 1 }, 'members', 2, 0, null]],
    ['[undefined, V4_2OF3]', [undefined, V4_2OF3], ['muted', 'not_identified', undefined, 'not_read', undefined, 0, null]],
    ['[undefined, V4_1OF2]', [undefined, V4_1OF2], ['bad', 'multisig', { m: 1, n: 2 }, 'members_one', 1, 1, null]],
    ['[CORAL, V3]', [CORAL, V3], ['warn', 'multisig', { m: 4, n: 6 }, 'members', 4, 1, 1]],
  ];
  for (const [name, authorities, want] of TABLE) {
    it(name, () => {
      const v = rowsAxes(critical(...authorities));
      expect([v.tone, v.control, v.counts, v.quantum, v.keys, v.basisRow, v.decidingRow]).toEqual(want);
    });
  }

  it('leaves the time lock out of the count: a time-locked multisig ties with the same threshold without one', () => {
    const untimed = behind(v4(5, members(10), 5));
    expect(rowsAxes(critical(V4_TL, untimed)).decidingRow).toBe(0);
    expect(rowsAxes(critical(untimed, V4_TL)).decidingRow).toBe(0);
    expect(rowsAxes(critical(untimed, V4_TL)).control).toBe('multisig');
  });
});

describe('controllers: what to do today', () => {
  const plan = (priority: ActionPlan['priority'], lines: ActionPlan['lines'], audience: ActionPlan['audience'] = 'team'): ActionPlan => ({ priority, walletCalm: false, lines, audience });
  const TEAM: [string, SolanaReport, ActionPlan][] = [
    ['Mint [V4_TL]', mintReport(critical(V4_TL)), plan('plan', ['migrationOrder'])],
    ['Mint [V4_2OF3]', mintReport(critical(V4_2OF3)), plan('plan', ['timeLock', 'migrationOrder'])],
    ['Mint [V4_1OF2]', mintReport(critical(V4_1OF2)), plan('step', ['threshold', 'timeLock', 'migrationOrder'])],
    ['Mint [V4_CFG_KEY]', mintReport(critical(V4_CFG_KEY)), plan('step', ['configAuthority', 'timeLock', 'migrationOrder'])],
    ['Mint [V4_CFG_PDA]', mintReport(critical(V4_CFG_PDA)), plan('plan', ['timeLock', 'controller', 'migrationOrder'])],
    ['Mint [V4_PDA_MEMBERS]', mintReport(critical(V4_PDA_MEMBERS)), plan('plan', ['timeLock', 'controller', 'migrationOrder'])],
    ['Mint [V3, CORAL]', mintReport(critical(V3, CORAL)), plan('plan', ['timeLockV4', 'migrationOrder'])],
    ['Mint [DAO]', mintReport(critical(DAO)), plan('plan', ['daoRules', 'migrationOrder'])],
    ['Mint [POOL]', mintReport(critical(POOL)), plan('plan', ['migrationOrder'])],
    ['Mint [NID_HISTORY, KEY]', mintReport(critical(NID_HISTORY, KEY)), plan('step', ['multisig', 'controller', 'migrationOrder'])],
    ['Program V4_TL', programReport(V4_TL), plan('plan', ['migrationOrder'])],
    ['Program V4_2OF3', programReport(V4_2OF3), plan('plan', ['timeLock', 'migrationOrder'])],
  ];
  const HOLDER: [string, SolanaReport, ActionPlan][] = [
    ['Wallet behind V4_TL', walletBehind(V4_TL), plan('plan', ['migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind V4_2OF3', walletBehind(V4_2OF3), plan('plan', ['timeLock', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind V4_1OF2', walletBehind(V4_1OF2), plan('plan', ['timeLock', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind V4_CFG_KEY', walletBehind(V4_CFG_KEY), plan('plan', ['configAuthority', 'timeLock', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind V3', walletBehind(V3), plan('plan', ['timeLockV4', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind CORAL', walletBehind(CORAL), plan('plan', ['timeLockV4', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Wallet behind V4_PDA_MEMBERS', walletBehind(V4_PDA_MEMBERS), plan('plan', ['controller', 'migrationOrder'], 'holder')],
    ['Wallet behind V4_CFG_PDA', walletBehind(V4_CFG_PDA), plan('plan', ['controller', 'migrationOrder'], 'holder')],
    ['Wallet behind DAO', walletBehind(DAO), plan('plan', ['daoRules', 'migrationOrder'], 'holder')],
    ['Wallet behind POOL', walletBehind(POOL), plan('plan', ['migrationOrder'], 'holder')],
    ['Empty wallet behind V4_TL', walletBehind(V4_TL, 0), plan('none', [], 'holder')],
    ['Token account owned behind V4_1OF2', tokenAccountReport(V4_1OF2, 3), plan('plan', ['timeLock', 'migrationOrder', 'walletWatch'], 'holder')],
    ['Stake withdrawer behind DAO', stakeReport(DAO, 2), plan('plan', ['daoRules', 'migrationOrder'], 'holder')],
  ];
  for (const [name, report, want] of [...TEAM, ...HOLDER]) {
    it(name, () => expect(actionPlan(report)).toEqual(want));
  }

  it('never says that nothing needs fixing when a controller is not identified', () => {
    const line = (report: SolanaReport) => priorityLine(actionPlan(report));
    for (const report of [programReport(PDA), programReport(NID_HISTORY), mintReport(critical(V4_CFG_PDA)), mintReport(critical(V4_PDA_MEMBERS)), walletBehind(V4_CFG_PDA), walletReport('pda', 1)])
      expect(line(report)).toBe('prioPlanPartial');
    expect(line(mintReport(critical(NID_HISTORY, KEY)))).toBe('prioStepPartial');
    expect(line(programReport(V4_TL))).toBe('prioPlan');
    expect(line(programReport(KEY))).toBe('prioStep');
    expect(line(mintReport(critical(null, null)))).toBe('prioNone');
    for (const key of Object.values(PARTIAL_PRIORITY_LINE)) {
      expect(t(key)).toContain('did not identify every controller');
      expect(t(key)).not.toMatch(/nothing/i);
    }
  });
});

describe('controllers: not covered by this result', () => {
  const controllerCard = (rows: ControlRow[], ownerControl: ProgramControl): SolanaReport => ({
    kind: 'controlled', title: 'squadsV4Title', body: 'squadsV4Body', subject: 'authority', rows, address: ADDRESS, read: READ,
    signsAs: [{ role: 'vault', index: 0, address: addr('GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW'), sol: 1 }], owner: SQUADS_V4, ownerControl,
  });
  const TABLE: [string, SolanaReport, CoverageId[]][] = [
    ['program, controller not found in history', programReport(NID_HISTORY), ['pdaNotIdentified', 'history', 'notChecked', 'codeCheckBound']],
    ['program, Squads v4 found in a transaction', programReport(V4_TL), ['history', 'notChecked', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']],
    ['program, the same controller found through the list of known controllers', programReport(V4_KNOWN), ['notChecked', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']],
    ['mint, one authority found through the list and one not found in history', mintReport(critical(V4_KNOWN, NID_HISTORY)), [
      'pdaNotIdentified', 'history', 'metadata', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound',
    ]],
    ['program, v4 multisig account as authority', programReport(NID_V4), ['pdaNotIdentified', 'notChecked', 'codeCheckBound']],
    ['mint behind a DAO', mintReport(critical(DAO, null)), ['metadata', 'daoRules', 'controllerProgram', 'codeCheckBound']],
    ['mint behind program-derived members', mintReport(critical(V4_PDA_MEMBERS, null)), ['pdaNotIdentified', 'metadata', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']],
    ['mint behind a stake pool', mintReport(critical(POOL, null)), ['pdaNotIdentified', 'metadata', 'controllerProgram', 'codeCheckBound']],
    ['mint with undecoded extensions', { ...mintReport(critical(KEY, null, undefined)), extensionsNotRead: true } as SolanaReport, ['metadata', 'extensionsNotRead', 'custody']],
    ['wallet behind Squads v4', walletBehind(V4_TL), ['history', 'spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']],
    ['wallet found through the list of known controllers', walletBehind(V4_KNOWN), ['spendingLimits', 'controllerProgram', 'custody', 'codeCheckBound']],
    ['wallet with a gap', { ...walletReport('pda', 1), gap: { code: 'not_matched', examined: 4, oldestTime: 1 } } as SolanaReport, ['pdaNotIdentified', 'history', 'codeCheckBound']],
    ['wallet not looked up past the limit', { ...walletReport('pda', 1), gap: { code: 'skipped', limit: 2 } } as SolanaReport, ['pdaNotIdentified', 'codeCheckBound']],
    ['scanned Squads v4 card, its program upgraded through a PDA', controllerCard([row('rowMembers', behind(v4(5, members(10), 5, { role: 'multisig', index: null })))], PDA), [
      'pdaNotIdentified', 'spendingLimits', 'custody', 'codeCheckBound',
    ]],
    ['scanned Squads v4 card, its program immutable', controllerCard([row('rowMembers', behind(v4(5, members(10), 5, { role: 'multisig', index: null })))], null), [
      'spendingLimits', 'custody', 'codeCheckBound',
    ]],
  ];
  for (const [name, report, want] of TABLE) {
    it(name, () => expect(coverageNotes(report)).toEqual(want));
  }
});

describe('gapLine', () => {
  it("states the engine's own limits", () => {
    expect(LOOKUP_LIMITS).toEqual({
      calls: SCAN_LIMITS.maxCalls, seconds: SCAN_LIMITS.deadlineMs / 1000, historyTargets: SCAN_LIMITS.historyTargets, transactions: SCAN_LIMITS.txsTotal,
      accountBytes: SCAN_LIMITS.accountSlice, derivations: SCAN_LIMITS.maxDerivations,
    });
  });

  const words = (gap: ControllerGap) => t(...gapLine(gap));
  it('says why a controller is not identified, in the result\'s own limits', () => {
    expect(words({ code: 'no_history', floor: { slot: 0, time: null, full: true } })).toMatch(/^Controller not identified: this RPC reports its full history/);
    expect(words({ code: 'no_history', floor: { slot: 469_336_118, time: 1_794_661_086_000, full: false } })).toBe(
      'Controller not identified: this RPC serves transactions from 2026-11-14 12:58 UTC on, and none of them lists this address.',
    );
    expect(words({ code: 'no_history', floor: { slot: 469_336_118, time: null, full: false } })).toContain('from slot 469,336,118 on');
    expect(gapLine({ code: 'no_history', floor: null })).toEqual(['nidNone']);
    expect(gapLine({ code: 'no_history' })).toEqual(['nidNone']);
    expect(words({ code: 'not_matched', examined: 4, oldestTime: 1_794_661_086_000 })).toContain('none of the 4 latest transactions of this address, back to 2026-11-14 12:58 UTC,');
    expect(gapLine({ code: 'not_matched', examined: 4, oldestTime: null })).toEqual(['nidNotMatchedNoTime', { n: 4 }]);
    expect(gapLine({ code: 'not_matched', examined: 1, oldestTime: 1_794_661_086_000 })).toEqual(['nidNotMatchedOne', { time: '2026-11-14 12:58 UTC' }]);
    expect(gapLine({ code: 'not_matched', examined: 1, oldestTime: null })).toEqual(['nidNotMatchedOneNoTime']);
    expect(words({ code: 'not_matched', examined: 0, oldestTime: null })).toContain('limit of 6 transactions');
    expect(words({ code: 'calls', limit: 12 })).toContain("this result's 12 requests");
    expect(words({ code: 'time', limit: 6 })).toContain('time limit of 6 seconds');
    expect(words({ code: 'derivations', limit: 1500 })).toContain('limit of 1,500 address derivations');
    expect(words({ code: 'skipped', limit: 2 })).toContain('at most 2 addresses per result');
    expect(words({ code: 'account_cut', read: 4096 })).toContain('the 4,096 bytes Scan reads of it');
    for (const code of ['rpc_refused', 'rpc_error', 'not_tried', 'v4_multisig_account', 'v3_multisig_account', 'no_crypto'] as const) expect(words({ code })).not.toMatch(/\{\w+\}/);
    expect(gapLine({ code: 'v3_multisig_account' })).toEqual(['nidV3Multisig']);
    expect(words({ code: 'on_card' })).toMatch(/^Controller not looked up: Scan does not look up the controllers on the card of a scanned multisig, DAO or stake pool\./);
  });

  it('returns only the keys GAP_KEYS lists, and every one of them', () => {
    const GAPS: ControllerGap[] = [
      { code: 'no_history', floor: { slot: 0, time: null, full: true } }, { code: 'no_history', floor: { slot: 5, time: 1, full: false } },
      { code: 'no_history', floor: { slot: 5, time: null, full: false } }, { code: 'no_history', floor: null },
      { code: 'not_matched', examined: 2, oldestTime: 1 }, { code: 'not_matched', examined: 2, oldestTime: null }, { code: 'not_matched', examined: 1, oldestTime: 1 },
      { code: 'not_matched', examined: 1, oldestTime: null }, { code: 'not_matched', examined: 0, oldestTime: null },
      { code: 'calls', limit: 12 }, { code: 'time', limit: 6 }, { code: 'derivations', limit: 1500 }, { code: 'rpc_refused' }, { code: 'rpc_error' },
      { code: 'not_tried' }, { code: 'skipped', limit: 2 }, { code: 'account_cut', read: 4096 }, { code: 'v4_multisig_account' }, { code: 'v3_multisig_account' },
      { code: 'no_crypto' }, { code: 'on_card' },
    ];
    expect(new Set(GAPS.map((g) => gapLine(g)[0]))).toEqual(new Set(GAP_KEYS));
  });
});

describe('R11 and the controller rules, over every card', () => {
  it('hold on all 24,000 mint cards of twenty authorities in three critical rows and a metadata row', () => {
    const AUTHORITIES: [string, Authority | undefined][] = [
      ['undefined', undefined], ['null', null], ['KEY', KEY], ['OTHER_KEY', OTHER_KEY], ['PDA', PDA], ['MULTISIG', MULTISIG], ['REPEATED', REPEATED],
      ['ONE_OF_TWO', ONE_OF_TWO], ['PDA_MS', PDA_MS], ['V4_TL', V4_TL], ['V4_1OF2', V4_1OF2], ['V4_CFG_KEY', V4_CFG_KEY], ['V4_CFG_PDA', V4_CFG_PDA],
      ['V4_PDA_MEMBERS', V4_PDA_MEMBERS], ['V4_ROLES', V4_ROLES], ['V3', V3], ['CORAL', CORAL], ['DAO', DAO], ['POOL', POOL], ['NID_HISTORY', NID_HISTORY],
    ];
    const OTHER: [string, Authority][] = [['null', null], ['KEY', KEY], ['PDA', PDA]];
    const LABELS: ControlRow['label'][] = ['rowMintAuthority', 'rowFreezeAuthority', 'rowPermanentDelegate'];
    const keysFor = (a: Authority | undefined) => keysToAct(a) ?? Infinity;
    const failures: string[] = [];
    let cards = 0;
    for (const a of AUTHORITIES) for (const b of AUTHORITIES) for (const c of AUTHORITIES) for (const d of OTHER) {
      cards++;
      const rows = [...[a, b, c].map(([, x], i) => row(LABELS[i], x)), row('rowMetadataUpdate', d[1], false)];
      const fail = (what: string) => failures.push(`${[a[0], b[0], c[0], d[0]].join(', ')}: ${what}`);
      const v = rowsAxes(rows);
      const held = rows.flatMap((r, i) => (r.critical && r.authority ? [{ a: r.authority, i }] : []));
      const basis = v.basisRow !== null ? rows[v.basisRow].authority : undefined;
      if (v.decidingRow !== null) {
        if (v.decidingRow !== v.basisRow) fail('marks a row other than the one the header describes');
        if (!rows[v.decidingRow].critical) fail('marks a row that is not critical');
        if (authorityBadge(rows[v.decidingRow].authority)[0] !== v.tone) fail('header tone differs from the marked row badge');
        if (authorityAxes(rows[v.decidingRow].authority).control !== v.control) fail('header control differs from the marked row');
        if (held.some((h) => keysFor(h.a) < keysFor(rows[v.decidingRow!].authority))) fail('marks a row that needs more keys than another');
      }
      if (held.length < 2 && v.decidingRow !== null) fail('marks a row with fewer than two critical authorities');
      if (rows.some((r) => r.critical && r.authority === undefined) && ['revoked', 'no_upgrade_key', 'no_critical'].includes(v.control)) fail(`claims ${v.control} with an unread critical row`);
      const basisController = basis?.controller;
      if (v.control === 'time_locked') {
        const ok = basisController?.type === 'squads_v4' && (basisController.timeLockSeconds ?? 0) > 0 && (basisController.configAuthority?.kind ?? 'burned') === 'burned';
        if (!ok) fail('time-locked without a time-locked Squads v4 basis');
      }
      if (v.control === 'dao' && basisController?.type !== 'governance') fail('DAO-controlled without a governance basis');
      if ((v.tone === 'bad') !== (keysToAct(basis) === 1)) fail(`tone ${v.tone} with keys to act ${keysToAct(basis)}`);
      if (v.evidence.level === 'inferred' || v.evidence.controller === 'inferred') fail('inferred evidence');
      for (const r of rows) {
        const e = rowEvidence(r.authority);
        if (e.level === 'inferred' || e.controller === 'inferred') fail('inferred row evidence');
      }
      const { lines } = actionPlan(mintReport(rows));
      if (lines.includes('multisig') && !lines.includes('migrationOrder')) fail('multisig line without the migration order line');
      if (lines.length === 1 && lines[0] === 'retry') continue;
      const heldControllers = held.flatMap((h) => (h.a?.controller ? [h.a.controller] : []));
      const v4TimeLock0 = heldControllers.some((x) => x.type === 'squads_v4' && (x.timeLockSeconds ?? 0) === 0 && x.configAuthority?.kind !== 'burned');
      const v3OrCoral = heldControllers.some((x) => x.type === 'squads_v3' || x.type === 'coral');
      if (lines.includes('timeLock') !== v4TimeLock0) fail('timeLock line differs from a held Squads v4 without a time lock');
      if (lines.includes('timeLockV4') !== v3OrCoral) fail('timeLockV4 line differs from a held Squads v3 or Coral');
    }
    expect(cards).toBe(24_000);
    expect(failures.slice(0, 5)).toEqual([]);
  });
});
