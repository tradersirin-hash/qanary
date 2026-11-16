import type { Address } from '@solana/kit';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { RECORD } from '../data/qday';
import { usd } from '../lib/format';
import type { Authority, ControlRow, Lockup, ReadInfo, SolanaReport, TokenValue } from '../lib/solana';
import { lockupText } from './Evidence';
import { SolanaResult } from './SolanaResult';
import { coverageNotes, verdictOf } from './verdict';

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
        expect(count(html, '<h3')).toBe(coverageNotes(report).length > 0 ? 2 : 1);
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
    // The header badge follows the title and the address chip; it was "No private key" before.
    expect(text).toMatch(/^Solana wallet\S+Program-controlledWho controls it/);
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
