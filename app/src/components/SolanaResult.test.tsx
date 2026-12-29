import type { Address } from '@solana/kit';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t, type Key } from '../copy';
import { RECORD } from '../data/qday';
import { usd } from '../lib/format';
import type { Authority, Controller, ControllerGap, ControlRow, Found, Lockup, Member, MemberKind, ReadInfo, SolanaReport, ThresholdController, TokenValue } from '../lib/solana';
import { lockupText } from './Evidence';
import { SolanaResult } from './SolanaResult';
import { actionPlan, coverageNotes, gapLine, PRIORITY_LINE, verdictOf } from './verdict';

const KEY: Authority = { address: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG' as Address, kind: 'exposed' };
const OTHER_KEY: Authority = { address: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar' as Address, kind: 'exposed' };
const PDA: Authority = { address: 'CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ' as Address, kind: 'pda' };
/** 2-of-4 with two Ed25519 keys and two program-derived signers. */
const MULTISIG: Authority = {
  ...KEY,
  multisig: { m: 2, signers: [KEY, OTHER_KEY, PDA, PDA].map((s) => ({ address: s!.address, kind: s!.kind })) },
};
const ADDRESS = 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG' as Address;
const MINT = 'So11111111111111111111111111111111111111112' as Address;
const HOST = 'solana-rpc.publicnode.com';
const READ: ReadInfo = { slots: { min: 466_443_963n, max: 466_443_965n }, at: Date.UTC(2026, 10, 23, 14, 5), rpcHost: HOST, jupiter: 'none' };

const row = (label: ControlRow['label'], authority: Authority | undefined, critical = true): ControlRow => ({ label, authority, critical });
const base = { address: ADDRESS, read: READ };
const controlled = (title: ControlRow['label'], body: ControlRow['label'], subject: 'holding' | 'authority', rows: ControlRow[], extra = {}): SolanaReport => ({
  ...base, kind: 'controlled', title, body, subject, rows, ...extra,
});
const lockup = (l: Partial<Lockup>): Lockup => ({ unixTimestamp: 0n, epoch: 0n, currentEpoch: 1079n, inForce: false, ...l });

const CARDS: [string, SolanaReport][] = [
  ['exposed wallet', {
    ...base, kind: 'wallet', key: 'exposed', sol: 2, solUsd: 300, tokens: [], tokensAvailable: true, totalUsd: 300, pricesPartial: false,
    pricesFailed: false, symbolsFailed: false, read: { ...READ, jupiter: 'prices' },
  }],
  ['empty exposed wallet', {
    ...base, kind: 'wallet', key: 'exposed', sol: 0, tokens: [], tokensAvailable: true, pricesPartial: false, pricesFailed: false, symbolsFailed: false,
  }],
  ['program-derived wallet', {
    ...base, kind: 'wallet', key: 'pda', sol: 1, tokens: [], tokensAvailable: true, pricesPartial: true, pricesFailed: false, symbolsFailed: false,
  }],
  ['program with an upgrade key', { ...base, kind: 'program', control: KEY }],
  ['program upgraded through a PDA', { ...base, kind: 'program', control: PDA }],
  ['program without an upgrade key', { ...base, kind: 'program', control: null }],
  ['closed program', { ...base, kind: 'program', control: 'closed' }],
  ['built-in program', { ...base, kind: 'program', control: 'builtin' }],
  ['program not read', { ...base, kind: 'program', control: undefined }],
  ['mint, multisig and key', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', MULTISIG), row('rowFreezeAuthority', KEY)], {
    value: { scope: 'supply', mint: ADDRESS, amount: 1_000_000, amountText: '1000000', usd: 250_000, price: 'ok' }, read: { ...READ, jupiter: 'prices' },
  })],
  ['mint, one key', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', KEY), row('rowFreezeAuthority', null)], {
    value: { scope: 'supply', mint: ADDRESS, amount: 5, amountText: '5', price: 'failed' },
  })],
  ['mint behind a multisig', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', MULTISIG), row('rowFreezeAuthority', null)], {
    value: { scope: 'supply', mint: ADDRESS, amount: null, amountText: null, price: 'not_computed' },
  })],
  ['revoked mint with a metadata key', controlled('mintTitle', 'mintBody', 'authority', [
    row('rowMintAuthority', null), row('rowFreezeAuthority', null), row('rowMetadataUpdate', KEY, false),
  ])],
  ['mint with an unread authority', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', undefined), row('rowFreezeAuthority', null)])],
  ['token account with a delegate', controlled('tokenAccountTitle', 'tokenAccountBody', 'holding', [
    row('rowOwner', KEY), { ...row('rowDelegate', OTHER_KEY), allowance: { scope: 'allowance', mint: MINT, amount: 0.5, amountText: '0.5', usd: 75, price: 'ok' } },
  ], { value: { scope: 'balance', mint: MINT, amount: 1.5, amountText: '1.5', usd: 225, price: 'ok' }, scanTarget: KEY!.address, mintTarget: MINT, read: { ...READ, jupiter: 'prices' } })],
  ['empty token account', controlled('tokenAccountTitle', 'tokenAccountBody', 'holding', [row('rowOwner', KEY)], {
    value: { scope: 'balance', mint: MINT, amount: 0, amountText: '0', price: 'zero' }, scanTarget: KEY!.address, mintTarget: MINT,
  })],
  ['stake with a lockup', controlled('stakeTitle', 'stakeBody', 'holding', [row('rowWithdrawer', KEY), row('rowStaker', OTHER_KEY, false), row('rowCustodian', OTHER_KEY, false)], {
    sol: 5, lockup: lockup({ unixTimestamp: BigInt(Date.UTC(2027, 0, 1) / 1000), inForce: true }), read: { ...READ, slots: { min: 7n, max: 7n } },
  })],
  ['ProgramData not read', controlled('programDataTitle', 'programDataBody', 'authority', [row('rowUpgradeAuthority', undefined)])],
  ['SPL multisig', controlled('multisigTitle', 'multisigBody', 'authority', [row('rowSigners', MULTISIG)])],
  ['account, owner upgrade key', { ...base, kind: 'account', owner: ADDRESS, ownerControl: KEY }],
  ['account, owner not read', { ...base, kind: 'account', owner: ADDRESS, ownerControl: undefined }],
  ['account, built-in owner', { ...base, kind: 'account', owner: ADDRESS, ownerControl: 'builtin' }],
];

const render = (report: SolanaReport) => renderToStaticMarkup(<SolanaResult report={report} onScan={() => {}} busy={false} />);
/** The visible text: tags and React's text separators removed, entities decoded. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
/** The source line: the last paragraph, under its rule. */
const sourceLine = (html: string) => textOf(html.match(/<p class="mt-5 border-t border-line pt-3 text-\[11px\][^"]*">(.*?)<\/p>/s)?.[1] ?? '');

describe('SolanaResult', () => {
  for (const [name, report] of CARDS) {
    describe(name, () => {
      const html = render(report);
      const text = textOf(html);
      const v = verdictOf(report);

      it('marks the row that sets the verdict only when one does (R11)', () => {
        expect(count(text, t('setsVerdict'))).toBe(v.decidingRow !== null ? 1 : 0);
      });

      it('states both axes in one list, with how the control was read', () => {
        expect(count(html, '<dl')).toBe(1);
        const dl = textOf(html.match(/<dl[^>]*>(.*?)<\/dl>/s)?.[1] ?? '');
        expect(dl).toContain(t('axisControl'));
        expect(dl).toContain(t('axisQuantum'));
        expect(dl).toMatch(/verified on-chain|not read/);
        expect(dl.includes(t('axisToday'))).toBe(v.today !== null);
      });

      it('ends with the slots, the UTC time and the RPC host, and never a URL path or query', () => {
        const line = sourceLine(html);
        expect(line).toMatch(/^Read-only · Solana mainnet · slots? [\d,]+( to [\d,]+)? · 2026-11-23 14:05 UTC · RPC: solana-rpc\.publicnode\.com/);
        expect(line).not.toMatch(/\?|\//);
        expect(html).toContain('<time dateTime="2026-11-23T14:05:00.000Z">');
      });

      it('claims no post-quantum control and shows no label of a later slice', () => {
        expect(html).not.toMatch(/post-quantum[- ]controlled/i);
        expect(html).not.toContain('Time-locked');
        expect(html).not.toContain('DAO-controlled');
      });

      it('lists what it does not cover exactly when there is something', () => {
        // Under the axes: what was read, what to do, and what is not covered, each in a panel with an h2.
        expect(count(html, '<h2')).toBe(coverageNotes(report).length > 0 ? 3 : 2);
        expect(text.includes(t('covTitle'))).toBe(coverageNotes(report).length > 0);
        expect(text).toContain(t('actTitle'));
      });

      it('fills every placeholder', () => expect(text).not.toMatch(/\{\w+\}/));

      it('never shows an unread authority as None', () => {
        const unread = report.kind === 'controlled' && report.rows.some((r) => r.authority === undefined);
        if (unread || (report.kind === 'program' && report.control === undefined) || (report.kind === 'account' && report.ownerControl === undefined)) {
          expect(text).toContain(t('authNotRead'));
          expect(text).toContain(t('evNotRead'));
        }
      });
    });
  }

  it('opens an exposed wallet with the calm line, and leaves the record line to the Today row', () => {
    const text = textOf(render(CARDS[0][1]));
    expect(text).toContain(t('helpSolCalm'));
    expect(text).not.toContain(t('helpRecord', { bits: RECORD.bits, target: RECORD.targetBits }));
    expect(text).toContain(t('todayKey', { bits: RECORD.bits, target: RECORD.targetBits }));
    expect(text).toContain(t('helpSolPlan'));
    expect(text).toContain(t('ctlSingleKey'));
    expect(sourceLine(render(CARDS[0][1]))).toMatch(/ · prices from Jupiter$/);
  });

  it('says there is nothing to do for an empty wallet', () => {
    const text = textOf(render(CARDS[1][1]));
    expect(text).toContain(t('prioNone'));
    expect(text).not.toContain(t('helpSolCalm'));
  });

  it('heads a program-derived wallet program-controlled, with its controller not identified', () => {
    const text = textOf(render(CARDS[2][1]));
    // The head: the title, the address chip, the time of the read and the verdict; it was "No private key" before.
    expect(text).toMatch(/^Scan report · Solana mainnetSolana wallet\S+Read 2026-11-23 14:05 UTCProgram-controlledWho controls it/);
    expect(text).toContain('verified on-chain · controller not identified');
    expect(text).toContain(t('covPdaNotIdentified'));
    expect(text).toContain(t('codeCheckBound'));
  });

  it('names the upgrade authority on the control axis of a program', () => {
    const text = textOf(render(CARDS[3][1]));
    expect(text).toContain(`${t('upgradeAuthority')}: ${t('ctlSingleKey')}`);
    expect(text).toContain(t('actForController'));
    expect(text).toContain(`${t('actForUser')} ${t('actUser')}`);
    expect(text).toContain(t('prioStep'));
  });

  it('marks the lone key of a mint, fills the multisig counts and shows the supply value', () => {
    const text = textOf(render(CARDS[9][1]));
    expect(text).toContain(`${t('rowFreezeAuthority')}${t('setsVerdict')}`);
    expect(text).toContain(t('valSupplyTitle'));
    expect(text).toContain(usd(250_000));
    expect(text).toContain(t('valTokens', { amount: '1,000,000' }));
    expect(text).toContain(t('valSupplyNote'));
    expect(textOf(render(CARDS[11][1]))).toContain(t('ctlMultisig', { m: 2, n: 4 }));
    expect(textOf(render(CARDS[11][1]))).toContain(t('qMultisig', { k: 2 }));
    // The header badge itself, before the axes list, fills the counts too.
    const header = render(CARDS[11][1]);
    expect(textOf(header.slice(0, header.indexOf('<dl')))).toContain(t('ctlMultisig', { m: 2, n: 4 }));
  });

  it('says when a price failed or an amount was not computed', () => {
    expect(textOf(render(CARDS[10][1]))).toContain(t('valPriceFailed'));
    const notComputed = textOf(render(CARDS[11][1]));
    expect(notComputed).toContain(t('valNotComputed'));
    expect(notComputed).not.toContain(' tokens');
  });

  it("states a delegate's allowance and offers to scan the owner and the mint", () => {
    const text = textOf(render(CARDS[14][1]));
    expect(text).toContain(t('valAllowanceUsd', { amount: '0.5', usd: usd(75) }));
    expect(text).toContain(t('valBalanceTitle'));
    expect(text).toContain(t('scanOwner'));
    expect(text).toContain(t('scanMint'));
    expect(text).toContain(t('covTokenAccountMint'));
  });

  it('says a delegate whose allowance exceeds the balance can move the whole balance, valued at the balance', () => {
    const tokenAccount = (balance: TokenValue, allowance: TokenValue) =>
      controlled('tokenAccountTitle', 'tokenAccountBody', 'holding', [row('rowOwner', KEY), { ...row('rowDelegate', OTHER_KEY), allowance }], { value: balance });
    const priced = textOf(render(tokenAccount(
      { scope: 'balance', mint: MINT, amount: 10, amountText: '10', usd: 10, price: 'ok' },
      { scope: 'allowance', mint: MINT, amount: 100, amountText: '100', usd: 10, price: 'ok', exceedsBalance: true },
    )));
    expect(priced).toContain(t('valAllowanceOverUsd', { amount: '100', usd: usd(10) }));
    expect(priced).not.toContain('can move up to');
    const empty = textOf(render(tokenAccount(
      { scope: 'balance', mint: MINT, amount: 0, amountText: '0', price: 'zero' },
      { scope: 'allowance', mint: MINT, amount: 0.5, amountText: '0.5', price: 'zero', exceedsBalance: true },
    )));
    expect(empty).toContain(t('valAllowanceOver', { amount: '0.5' }));
    expect(empty).not.toContain('can move up to');
  });

  it('writes a balance, an allowance and a supply exactly, never rounded to 0 next to "verified on-chain"', () => {
    const tokenAccount = controlled('tokenAccountTitle', 'tokenAccountBody', 'holding', [
      row('rowOwner', KEY),
      { ...row('rowDelegate', OTHER_KEY), allowance: { scope: 'allowance', mint: MINT, amount: 1.00004, amountText: '1.00004', price: 'none', exceedsBalance: true } },
    ], { value: { scope: 'balance', mint: MINT, amount: 4e-9, amountText: '0.000000004', price: 'none' } });
    const text = textOf(render(tokenAccount));
    expect(text).toContain(t('valTokens', { amount: '0.000000004' }));
    expect(text).not.toContain(t('valTokens', { amount: '0' }));
    expect(text).toContain(t('valAllowanceOver', { amount: '1.00004' }));
    const mint = controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', KEY), row('rowFreezeAuthority', null)], {
      value: { scope: 'supply', mint: ADDRESS, amount: 18446744073709.55, amountText: '18446744073709.551615', price: 'none' },
    });
    expect(textOf(render(mint))).toContain(t('valTokens', { amount: '18,446,744,073,709.551615' }));
  });

  it('says a frozen token account is frozen, and keeps who holds each authority', () => {
    const [name, open] = CARDS[14];
    expect(name).toBe('token account with a delegate');
    const frozen = textOf(render({ ...open, frozen: true } as SolanaReport));
    expect(frozen).toContain(t('tokenFrozen'));
    expect(frozen).toContain(t('rowDelegate'));
    expect(textOf(render(open))).not.toContain(t('tokenFrozen'));
  });

  it('shows the lockup end date of a stake account', () => {
    expect(textOf(render(CARDS[16][1]))).toContain(t('lockupUntil', { date: '2027-01-01 00:00 UTC' }));
    expect(sourceLine(render(CARDS[16][1]))).toContain('slot 7 ·');
  });
});

describe('lockupText', () => {
  const DATE = BigInt(Date.UTC(2027, 0, 1) / 1000);
  it('picks the line for the fields set and whether the lockup is in force', () => {
    expect(lockupText(lockup({ unixTimestamp: DATE, inForce: true }))).toBe(
      "Locked until 2027-01-01 00:00 UTC. Until then, a withdrawal also needs the lockup custodian's signature.",
    );
    expect(lockupText(lockup({ unixTimestamp: DATE }))).toBe('No lockup in force: it ended 2027-01-01 00:00 UTC.');
    expect(lockupText(lockup({ epoch: 1200n, inForce: true }))).toBe(
      "Locked until epoch 1,200; this read is in epoch 1,079. Until then, a withdrawal also needs the lockup custodian's signature.",
    );
    expect(lockupText(lockup({ epoch: 900n }))).toBe('No lockup in force: it ended at epoch 900.');
    expect(lockupText(lockup({ unixTimestamp: DATE, epoch: 1200n, inForce: true }))).toMatch(/^Locked until 2027-01-01 00:00 UTC and epoch 1,200; this read is in epoch 1,079\. Until both have passed/);
    expect(lockupText(lockup({ unixTimestamp: DATE, epoch: 900n }))).toBe('No lockup in force: it ended 2027-01-01 00:00 UTC and at epoch 900.');
  });

  it('gives the raw unix time for a date no calendar line can write', () => {
    expect(lockupText(lockup({ unixTimestamp: 9223372036854775807n, inForce: true }))).toMatch(/^Locked until unix time 9223372036854775807\. /);
  });
});

// Controllers the lookup identified, and the reasons one was not.

const addr = (s: string) => s as Address;
const member = (n: number, kind: MemberKind = 'exposed', flags = 7): Member => ({
  address: addr(`Member${n}${kind}`), kind, initiate: (flags & 1) !== 0, vote: (flags & 2) !== 0, execute: (flags & 4) !== 0,
});
const SIG = '5xKq3nE8wYbq2tRz7uVd9pLm4cHs6aJf1gWk8eNr3TyUq2vXb7oP9iMd4sZa6hGc';
const V4_MULTISIG = addr('6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM');
const V3_MULTISIG = addr('BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ');
const v4 = (threshold: number, list: Member[], memberKeys: number | null, extra: Partial<ThresholdController & { found: Found }> = {}): Controller => ({
  type: 'squads_v4', program: addr('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf'), multisig: V4_MULTISIG, role: 'vault', index: 0, threshold, members: list,
  memberKeys, timeLockSeconds: 0, configAuthority: null, found: { source: 'account' }, ...extra,
});
const VAULT = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const behind = (controller: Controller, address = VAULT): Authority => ({ address: addr(address), kind: 'pda', controller });
/** 5 of the 10 members who can vote, a 24 h time lock; one member is a program-derived address that cannot execute,
 *  and one cannot vote. */
const V4_TL = behind(v4(5, [...Array.from({ length: 9 }, (_, i) => member(i)), member(9, 'pda', 3), member(10, 'exposed', 5)], 5, { timeLockSeconds: 86_400, found: { source: 'transaction', signature: SIG } }));
const V4_2OF3 = behind(v4(2, [member(1), member(2), member(3, 'exposed', 3)], 2));
const V4_CFG_KEY = behind(v4(3, Array.from({ length: 5 }, (_, i) => member(i)), 3, { timeLockSeconds: 3600, configAuthority: { address: KEY!.address, kind: 'exposed' } }));
const DAO = behind(
  {
    type: 'governance', program: addr('GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf'), governance: addr('6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF'), role: 'treasury',
    realm: addr('7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar'), listed: false, found: { source: 'account' },
  },
  'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n',
);
const POOL_CONTROLLER: Controller = {
  type: 'stake_pool', program: addr('SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy'), pool: addr('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'), role: 'withdraw_authority',
  manager: { address: addr('CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ'), kind: 'pda' }, staker: { address: KEY!.address, kind: 'exposed' },
  poolMint: MINT, poolMintMatches: true, mintAuthorityMatches: null, found: { source: 'transaction', signature: SIG },
};
const PQ_KEY = behind({ type: 'pq_key', role: 'key', scheme: 'ML-DSA-44', found: { source: 'transaction', signature: SIG } }, 'E5viCxsRDRcgo5dZZN9YrHFATrLqxW6ssiJSFAbtEyUU');
const gapped = (gap: ControllerGap): Authority => ({ ...PDA!, gap });
const NO_HISTORY = gapped({ code: 'no_history', floor: { slot: 469_336_118, time: 1_794_661_086_000, full: false } });
const V3_CARD = controlled('squadsV3Title', 'squadsV3Body', 'authority', [
  row('rowMembers', behind({
    type: 'squads_v3', program: addr('SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu'), multisig: V3_MULTISIG, role: 'multisig', index: null, threshold: 4,
    members: Array.from({ length: 6 }, (_, i) => member(i)), memberKeys: 4, timeLockSeconds: null, configAuthority: null, found: { source: 'account' },
  }, V3_MULTISIG)),
], {
  address: V3_MULTISIG,
  signsAs: [
    { role: 'self', index: 0, address: V3_MULTISIG, sol: 0.5 },
    { role: 'authority', index: 1, address: addr('AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz'), sol: 12 },
  ],
  owner: addr('SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu'), ownerControl: KEY,
});

const CONTROLLER_CARDS: [string, SolanaReport][] = [
  ['program behind a time-locked Squads v4 vault', { ...base, kind: 'program', control: V4_TL }],
  ['mint behind a DAO treasury', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', DAO), row('rowFreezeAuthority', null)])],
  ['mint behind a PDA and a 2-of-3', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', PDA), row('rowFreezeAuthority', V4_2OF3)])],
  ['mint behind a config authority', controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', V4_CFG_KEY), row('rowFreezeAuthority', null)])],
  ['program-derived wallet behind a stake pool', {
    ...base, kind: 'wallet', key: 'pda', sol: 3, tokens: [], tokensAvailable: true, pricesPartial: false, pricesFailed: false, symbolsFailed: false, controller: POOL_CONTROLLER,
    read: { ...READ, transactions: 2 },
  }],
  ['program with no history in the RPC', { ...base, kind: 'program', control: NO_HISTORY }],
  ['scanned Squads v3 multisig', V3_CARD],
  ['program that a native post-quantum key can upgrade', { ...base, kind: 'program', control: PQ_KEY }],
  ['wallet of a native post-quantum key', {
    ...base, kind: 'wallet', key: 'pda', sol: 3, tokens: [], tokensAvailable: true, pricesPartial: false, pricesFailed: false, symbolsFailed: false, controller: PQ_KEY!.controller,
    read: { ...READ, transactions: 1 },
  }],
];

describe('SolanaResult with controllers', () => {
  for (const [name, report] of CONTROLLER_CARDS) {
    describe(name, () => {
      const html = render(report);
      const text = textOf(html);
      const v = verdictOf(report);

      it('fills every placeholder and keeps one list of axes', () => {
        expect(text).not.toMatch(/\{\w+\}/);
        expect(count(html, '<dl')).toBe(1);
      });

      it('states the time lock in the list exactly when the controller has one', () => {
        const dl = textOf(html.match(/<dl[^>]*>(.*?)<\/dl>/s)?.[1] ?? '');
        expect(dl.includes(t('axisTimeLock'))).toBe(v.timeLock !== undefined);
      });

      it('claims no post-quantum control, no inference and no RPC path', () => {
        expect(html).not.toMatch(/post-quantum[- ]controlled/i);
        expect(text).not.toContain(t('evInferred'));
        expect(html).not.toMatch(/publicnode\.com\/|api-key/);
        expect(sourceLine(html)).not.toMatch(/\?|\//);
      });

      it('marks the row that sets the verdict only when one does (R11)', () => {
        expect(count(text, t('setsVerdict'))).toBe(v.decidingRow !== null ? 1 : 0);
      });
    });
  }

  it('heads a time-locked Squads v4 vault and says how long an approved transaction waits', () => {
    const html = render(CONTROLLER_CARDS[0][1]);
    const text = textOf(html);
    expect(text).toContain('Time-locked 5-of-10 multisig');
    expect(text).toContain(`${t('upgradeAuthority')}: Time-locked 5-of-10 multisig`);
    const dl = textOf(html.match(/<dl[^>]*>(.*?)<\/dl>/s)?.[1] ?? '');
    expect(dl).toContain('An approved transaction waits 24 h before it can run.');
    expect(dl).toContain('verified on-chain · controller verified on-chain');
    expect(text).toContain(t('authV4Locked', { m: 5, n: 10 }));
    expect(text).toContain(t('ctlrV4Vault', { index: 0 }));
    expect(text).toContain(t('ctlrApprove', { m: 5, n: 10 }));
    expect(text).toContain(t('ctlrNonVoting', { n: 1 }));
    expect(text).toContain(t('ctlrMembers', { kinds: '10 Ed25519 keys, 1 program-derived address' }));
    expect(text).toContain(t('ctlrConfigNone'));
    expect(text).toContain(t('covSpendingLimits'));
    expect(text).toContain(t('covHistory'));
  });

  it('lists the members collapsed, each with its kind and the permissions it lacks', () => {
    const html = render(CONTROLLER_CARDS[0][1]);
    expect(count(html, '<details')).toBe(1);
    expect(html).not.toMatch(/<details[^>]* open/);
    const members = textOf(html.match(/<details[^>]*>(.*?)<\/details>/s)?.[1] ?? '');
    expect(members).toContain(t('ctlrShowMembers', { n: 11 }));
    expect(count(members, t('vPda'))).toBe(1);
    expect(count(members, t('ctlrNoExecute'))).toBe(1);
    expect(count(members, t('ctlrNoVote'))).toBe(1);
    expect(members).not.toContain(t('ctlrNoInitiate'));
  });

  it('links the transaction it was found in on Solscan', () => {
    const html = render(CONTROLLER_CARDS[0][1]);
    expect(html).toContain(`href="https://solscan.io/tx/${SIG}"`);
    expect(textOf(html)).toContain(`Found in transaction ${SIG.slice(0, 4)}…${SIG.slice(-4)}: Scan derived this address`);
    expect(textOf(render(CONTROLLER_CARDS[1][1]))).toContain(t('ctlrFoundAccount'));
  });

  it('says when the list of known controllers led to it; the rest of the card is the same, without the note on history', () => {
    const known = behind({ ...V4_TL!.controller!, found: { source: 'known' } });
    const through: SolanaReport = { ...base, kind: 'program', control: V4_TL };
    const report: SolanaReport = { ...through, control: known };
    const text = textOf(render(report));
    const line = "Found through Qanary's list of known controllers, then confirmed on-chain: this address derives from that account, read just now.";
    expect(t('ctlrFoundKnown')).toBe(line);
    expect(text).toContain(line);
    expect(text).not.toContain('Found in transaction');
    expect(text).not.toContain(t('covHistory'));
    expect(text).toContain('Time-locked 5-of-10 multisig');
    expect(text).toContain('verified on-chain · controller verified on-chain');
    // What to do today follows from the identified controller: no line asks who it is.
    expect(actionPlan(report)).toEqual(actionPlan(through));
    for (const key of ['prioPlanPartial', 'prioStepPartial', 'actController'] as const) expect(text).not.toContain(t(key));
    expect(text).toContain(t(PRIORITY_LINE[actionPlan(report).priority]));
  });

  it('heads a mint behind a DAO treasury "DAO-controlled", and says the program is not in the Realms list', () => {
    const text = textOf(render(CONTROLLER_CARDS[1][1]));
    expect(text).toContain('DAO-controlled');
    expect(text).toContain(t('tlNotRead'));
    expect(text).toContain(t('ctlrGovTreasury'));
    expect(text).toContain(t('ctlrNotListed'));
    expect(text).toContain(t('actDaoRules'));
    expect(text).toContain(t('covDaoRules'));
  });

  it('marks the 2-of-3 as the row that sets the verdict over a program-derived address', () => {
    const text = textOf(render(CONTROLLER_CARDS[2][1]));
    expect(text).toContain(`${t('rowFreezeAuthority')}${t('setsVerdict')}`);
    expect(text).toContain(t('ctlMultisig', { m: 2, n: 3 }));
    expect(text).toContain(t('actTimeLock'));
  });

  it('never calls a multisig whose config authority can change its time lock time-locked', () => {
    const text = textOf(render(CONTROLLER_CARDS[3][1]));
    expect(text).not.toContain('Time-locked');
    expect(text).not.toContain('time-locked');
    expect(text).toContain(t('tlConfig', { duration: '1 h' }));
    expect(text).toContain(t('ctlrConfigKey'));
    expect(text).toContain(t('qConfigKey'));
    expect(text).toContain(t('actConfigAuthority'));
  });

  it('heads a program-owned account by the controller behind its owner program\'s upgrade authority', () => {
    const account = (ownerControl: Authority): SolanaReport => ({ ...base, kind: 'account', owner: ADDRESS, ownerControl });
    const dl = (report: SolanaReport) => textOf(render(report).match(/<dl[^>]*>(.*?)<\/dl>/s)?.[1] ?? '');
    const oneOfTwo = dl(account(behind(v4(1, [member(1), member(2)], 1))));
    expect(oneOfTwo).toContain(t('vProgramControlled'));
    expect(oneOfTwo).toContain(t('qOwnerKey'));
    expect(oneOfTwo).toContain(t('axisToday'));
    // That multisig can replace the owner program; it is not what controls the account.
    for (const label of ['repController', 'repVoting', 'repMembers', 'repApprovals'] as Key[]) expect(oneOfTwo).not.toContain(t(label));
    expect(textOf(render(account(behind(v4(1, [member(1), member(2)], 1)))))).toContain(t('prioStep'));
    const locked = dl(account(V4_TL));
    expect(locked).toContain(t('qOwnerMembers', { k: 5 }));
    expect(locked).toContain('An approved transaction waits 24 h before it can run.');
    expect(textOf(render(account(V4_TL)))).toContain(t('prioPlan'));
    const dao = dl(account(DAO));
    expect(dao).toContain(t('qOwnerDao'));
    expect(dao).toContain(t('tlNotRead'));
    const pool = dl(account(behind(POOL_CONTROLLER)));
    expect(pool).toContain(t('qOwnerPda'));
    expect(pool).not.toContain(t('axisTimeLock'));
  });

  it('says a config authority no key can sign for leaves the config as it is, and suggests no time lock', () => {
    const frozen = behind(v4(2, [member(1), member(2), member(3)], 2, { configAuthority: { address: addr('BurnedConfigAuthority'), kind: 'burned' } }));
    const text = textOf(render(controlled('mintTitle', 'mintBody', 'authority', [row('rowMintAuthority', frozen), row('rowFreezeAuthority', null)])));
    expect(text).toContain(t('ctlrConfigBurned'));
    expect(text).not.toContain(t('ctlrConfigNone'));
    expect(text).toContain(t('tlNone'));
    expect(text).not.toContain(t('actTimeLock'));
    expect(text).not.toContain(t('actConfigAuthority'));
  });

  it('shows a program-derived wallet\'s stake pool, its manager and staker, and the transactions read', () => {
    const html = render(CONTROLLER_CARDS[4][1]);
    const text = textOf(html);
    expect(text).toContain(t('ctlrPoolWithdraw'));
    expect(text).toContain(t('ctlrManagerNote'));
    expect(text).toContain(t('ctlrPoolMint'));
    expect(text).not.toContain(t('ctlrPoolMintAuthority'));
    expect(text).toContain(t('ctlrScan'));
    expect(sourceLine(html)).toContain(' · 2 transactions read');
  });

  it('states the native post-quantum key, its scheme and the transaction, with no address to scan further', () => {
    const [program, wallet] = CONTROLLER_CARDS.filter(([name]) => name.includes('native post-quantum key')).map(([, report]) => render(report));
    for (const html of [program, wallet]) {
      const text = textOf(html);
      expect(text).toContain(t('ctlSingleKey'));
      expect(text).toContain(t('qPqKey'));
      expect(text).toContain('A native post-quantum key (ML-DSA-44) signs as this address.');
      expect(text).toContain(`Found in transaction ${SIG.slice(0, 4)}…${SIG.slice(-4)}: this key signed it, and Scan derived the address from the public key in it.`);
      expect(html).toContain(`href="https://solscan.io/tx/${SIG}"`);
      expect(text).toContain(t('prioNone'));
      for (const key of ['ctlrScan', 'walletPdaBody', 'upgradePda', 'qPda', 'todayKey', 'actMigrationOrder', 'covPdaNotIdentified'] as const) expect(text, key).not.toContain(t(key));
      expect(text).not.toMatch(/\bsafe|secure\b|quantum[- ]exposed/i);
    }
    expect(textOf(program)).toContain(t('upgradePqKey'));
    expect(textOf(program)).toContain(t('authPqKey'));
    expect(textOf(wallet)).toContain(t('walletPqKeyBody'));
  });

  it('says why a controller is not identified, and what to try when it can help', () => {
    const GAPS: ControllerGap[] = [
      { code: 'no_history', floor: { slot: 0, time: null, full: true } }, { code: 'no_history', floor: { slot: 469_336_118, time: 1_794_661_086_000, full: false } },
      { code: 'no_history', floor: { slot: 469_336_118, time: null, full: false } }, { code: 'no_history', floor: null },
      { code: 'not_matched', examined: 4, oldestTime: 1_794_661_086_000 }, { code: 'not_matched', examined: 4, oldestTime: null },
      { code: 'not_matched', examined: 1, oldestTime: 1_794_661_086_000 }, { code: 'not_matched', examined: 0, oldestTime: null },
      { code: 'calls', limit: 12 }, { code: 'time', limit: 6 }, { code: 'derivations', limit: 1500 }, { code: 'rpc_refused' }, { code: 'rpc_error' },
      { code: 'not_tried' }, { code: 'skipped', limit: 2 }, { code: 'account_cut', read: 4096 }, { code: 'v4_multisig_account' }, { code: 'v3_multisig_account' },
      { code: 'no_crypto' }, { code: 'on_card' },
    ];
    for (const gap of GAPS) {
      const text = textOf(render({ ...base, kind: 'program', control: gapped(gap) }));
      expect(text, gap.code).toContain(t(...gapLine(gap)));
      expect(text, gap.code).not.toMatch(/\{\w+\}/);
      expect(text, gap.code).toContain('verified on-chain · controller not identified');
      expect(text, gap.code).toContain(t('prioPlanPartial'));
      expect(text, gap.code).toContain(`${t('actForUser')} ${t('actUserPartial')}`);
      expect(text, gap.code).not.toContain(t('prioPlan'));
      expect(text, gap.code).not.toContain(t('actUser'));
      // A multisig account is itself the thing to scan: a Scan button instead of the hint. A row a controller card did
      // not look up names the address to scan instead.
      const multisigAccount = gap.code === 'v4_multisig_account' || gap.code === 'v3_multisig_account';
      const hint = !['not_tried', 'skipped', 'on_card'].includes(gap.code) && !multisigAccount;
      expect(text.includes(t('ctlrScanHint')), gap.code).toBe(hint);
      expect(text.includes(t('ctlrScan')), gap.code).toBe(multisigAccount);
    }
    expect(textOf(render(CONTROLLER_CARDS[5][1]))).toContain('this RPC serves transactions from 2026-11-14 12:58 UTC on');
  });

  it('lists what a scanned multisig signs as, with a Scan button for each address but its own, and who can upgrade its program', () => {
    const html = render(V3_CARD);
    const text = textOf(html);
    expect(text).toContain(t('ctlrSignsAs'));
    expect(text).toContain(t('ctlrRoleSelf'));
    expect(text).toContain(t('ctlrRoleAuthority', { index: 1 }));
    expect(text).toContain('12 SOL');
    expect(count(html, `>${t('scan')}</button>`)).toBe(1);
    expect(text).not.toContain(t('ctlrScan'));
    expect(text).toContain(t('ownerProgram'));
    expect(text).toContain(`${t('ownerUpgrade')}`);
    expect(text).toContain(t('authExposed'));
    // The members row is the scanned address, so it carries no address chip of its own: the header has the only one.
    expect(count(html, `title="${V3_MULTISIG}"`)).toBe(2);
    expect(text).toContain(t('authV3', { m: 4, n: 6 }));
    expect(text).toContain(t('tlNoneType'));
    expect(text).toContain(t('actTimeLockV4'));
    // The members row is the scanned multisig's own account.
    expect(text).toContain(t('ctlrFoundAccount'));
  });

  it('says a scanned stake pool\'s withdraw authority is derived from the pool, and why its program-derived rows have no controller', () => {
    const pool = addr('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb');
    const withdraw = addr('6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS');
    const notLookedUp = (a: Authority): Authority => ({ ...a!, gap: { code: 'on_card' } });
    const card = controlled('stakePoolTitle', 'stakePoolBody', 'authority', [
      row('rowWithdrawAuthority', behind({ ...POOL_CONTROLLER, poolMintMatches: null, mintAuthorityMatches: true, found: { source: 'account' } }, withdraw)),
      row('rowManager', notLookedUp(PDA), false),
      row('rowStaker', KEY, false),
    ], {
      address: pool,
      signsAs: [{ role: 'withdraw_authority', index: null, address: withdraw, sol: 0 }],
      owner: POOL_CONTROLLER.program, ownerControl: notLookedUp({ address: addr(VAULT), kind: 'pda' }),
    });
    const html = render(card);
    const text = textOf(html);
    // The withdraw authority is not the scanned account: it was derived from it.
    expect(text).toContain(t('ctlrFoundCard'));
    expect(text).not.toContain(t('ctlrFoundAccount'));
    expect(text).toContain(t('ctlrPoolMintAuthority'));
    // The manager and the program's upgrade authority, both program-derived: a line says why no controller is named,
    // with a Scan button for each, and never the hint.
    expect(count(text, 'verified on-chain · controller not identified')).toBe(2);
    expect(count(text, t('nidOnCard'))).toBe(2);
    expect(text).not.toContain(t('ctlrScanHint'));
    expect(text).not.toContain(t('ctlrScan'));
    // Those two, and the withdraw authority in the signs-as list.
    expect(count(html, `>${t('scan')}</button>`)).toBe(3);
    expect(text).toContain(t('covPdaNotIdentified'));
  });
});
