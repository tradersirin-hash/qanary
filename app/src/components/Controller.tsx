import type { Address } from '@solana/kit';
import type { ReactNode } from 'react';
import { t, type Key } from '../copy';
import { short } from '../lib/format';
import { solscan, solscanTx } from '../lib/links';
import type { Authority, Controller, ControllerGap, Member, MemberKind } from '../lib/solana';
import { AddressChip, Badge, Button, rich, type Tone } from './ui';
import { controllerCounts, gapLine, thresholdOf, timeLockLine, timeLockOf } from './verdict';

// The controller behind a program-derived address, under its row (or under a program-derived wallet's body): what it
// is, its threshold, members, config authority and time lock, how it was found, and a button to scan it. When it was
// not identified, the reason and what to try. Every fact is text; badges and colours only repeat it.

const LINE = 'text-xs leading-5 text-fg-muted';
const ROW = 'flex flex-wrap items-center gap-x-2 gap-y-1';
const LINK = 'font-mono text-fg underline decoration-line-strong underline-offset-2 hover:text-canary';

/** "6 Ed25519 keys, 1 program-derived address": the kinds of a multisig's members. */
export function memberKinds(members: Member[]): string {
  const count = (kind: MemberKind) => members.filter((m) => m.kind === kind).length;
  const part = (n: number, one: Key, many: Key) => (n === 0 ? [] : [n === 1 ? t(one) : t(many, { n })]);
  return [
    ...part(count('exposed'), 'kindKey', 'kindKeys'),
    ...part(count('pda'), 'kindPda', 'kindPdas'),
    ...part(count('burned'), 'kindBurned', 'kindBurnedMany'),
  ].join(', ');
}

/** The badge of a key a controller lists: an Ed25519 key, a program-derived address, or an address no key signs for. */
const KIND_BADGE: Readonly<Record<MemberKind, [Tone, Key]>> = { exposed: ['bad', 'authExposed'], pda: ['warn', 'vPda'], burned: ['muted', 'ctlrBurned'] };

/** The line of a Squads v4 config authority, by its kind. */
const CONFIG_LINE: Readonly<Record<MemberKind, Key>> = { exposed: 'ctlrConfigKey', pda: 'ctlrConfigPda', burned: 'ctlrConfigBurned' };

const chip = (address: Address) => <AddressChip value={address} href={solscan(address)} />;

/** What the address is to its controller, and the controller's own address. Nothing for the scanned multisig itself. */
function roleLine(c: Controller): ReactNode {
  switch (c.role) {
    case 'vault':
      return <>{t('ctlrV4Vault', { index: c.index ?? 0 })} {chip(c.multisig)}</>;
    case 'authority':
      return <>{t('ctlrV3Authority', { index: c.index ?? 0 })} {chip(c.multisig)}</>;
    case 'signer':
      return <>{t('ctlrCoralSigner')} {chip(c.multisig)}</>;
    case 'governance':
      return t('ctlrGovAccount');
    case 'treasury':
      return <>{t('ctlrGovTreasury')} {chip(c.governance)}</>;
    case 'withdraw_authority':
      return <>{t('ctlrPoolWithdraw')} {chip(c.pool)}</>;
    case 'key':
      return t('ctlrPqKey', { scheme: c.scheme });
    case 'multisig':
      return null;
  }
}

/** The address the Scan button opens: the multisig, the governance account or the pool. None for a post-quantum key, which
 *  signs as the scanned address itself. */
function controllerAddress(c: Controller): Address | null {
  if (c.type === 'pq_key') return null;
  if (c.type === 'governance') return c.governance;
  if (c.type === 'stake_pool') return c.pool;
  return c.multisig;
}

function Members({ c }: { c: NonNullable<ReturnType<typeof thresholdOf>> }) {
  const v4 = c.type === 'squads_v4';
  return (
    <details className="w-full">
      <summary className="cursor-pointer text-xs font-medium text-fg">{t('ctlrShowMembers', { n: c.members.length })}</summary>
      <ul className="mt-2 space-y-1.5">
        {c.members.map((m, i) => (
          // A member is listed once on-chain; the index keeps the key unique even so.
          <li key={`${i}-${m.address}`} className={ROW}>
            {chip(m.address)}
            {m.kind === 'pda' && <Badge tone="warn" label="vPda" />}
            {m.kind === 'burned' && <Badge tone="muted" label="ctlrBurned" />}
            {v4 && !m.vote && <Badge tone="muted" label="ctlrNoVote" />}
            {v4 && !m.initiate && <Badge tone="muted" label="ctlrNoInitiate" />}
            {v4 && !m.execute && <Badge tone="muted" label="ctlrNoExecute" />}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** A threshold controller: who must approve, its members' kinds, its config authority and time lock, and its members. */
function ThresholdFacts({ a, c }: { a: NonNullable<Authority>; c: NonNullable<ReturnType<typeof thresholdOf>> }) {
  const counts = controllerCounts(c);
  const nonVoting = c.members.filter((m) => !m.vote).length;
  const lock = timeLockOf(a);
  return (
    <>
      <p className={LINE}>{t(c.type === 'squads_v4' ? 'ctlrApprove' : 'ctlrApproveAll', counts)}</p>
      {c.type === 'squads_v4' && nonVoting > 0 && <p className={LINE}>{t('ctlrNonVoting', { n: nonVoting })}</p>}
      <p className={LINE}>{t('ctlrMembers', { kinds: memberKinds(c.members) })}</p>
      {c.type === 'squads_v4' &&
        (c.configAuthority ? (
          <p className={`${LINE} ${ROW}`}>
            <span>{t(CONFIG_LINE[c.configAuthority.kind])}</span>
            {chip(c.configAuthority.address)}
          </p>
        ) : (
          <p className={LINE}>{t('ctlrConfigNone')}</p>
        ))}
      {lock && (
        <p className={LINE}>
          <span className="font-medium text-fg">{t('axisTimeLock')}:</span> {t(...timeLockLine(lock))}
        </p>
      )}
      <Members c={c} />
    </>
  );
}

/** A labelled key a controller lists, with its kind. */
function KeyLine({ label, k }: { label: Key; k: { address: Address; kind: MemberKind } }) {
  const [tone, text] = KIND_BADGE[k.kind];
  return (
    <p className={`${LINE} ${ROW}`}>
      <span>{t(label)}</span>
      {chip(k.address)}
      <Badge tone={tone} label={text} />
    </p>
  );
}

/** Roles whose address is the controller account itself: a scanned multisig, or a governance account. */
const OWN_ACCOUNT = new Set<Controller['role']>(['multisig', 'governance']);

/** How the controller was found: from the address's own account, from the account scanned here (on a controller card,
 *  a pool's withdraw authority is derived from the scanned pool), through the list of known controllers, or in a
 *  transaction. */
function Found({ c, onCard }: { c: Controller; onCard: boolean }) {
  if (c.found.source === 'account') return <p className={LINE}>{t(onCard && !OWN_ACCOUNT.has(c.role) ? 'ctlrFoundCard' : 'ctlrFoundAccount')}</p>;
  if (c.found.source === 'known') return <p className={LINE}>{t('ctlrFoundKnown')}</p>;
  const { signature } = c.found;
  return (
    <p className={`${LINE} wrap-anywhere`}>
      {rich(c.type === 'pq_key' ? 'ctlrFoundPqKey' : 'ctlrFoundTx', {
        sig: (
          <a href={solscanTx(signature)} target="_blank" rel="noreferrer" title={signature} className={LINK}>
            {short(signature)}
          </a>
        ),
      })}
    </p>
  );
}

function GapLines({ gap, address, onScan, busy }: { gap: ControllerGap; address: Address; onScan: (addr: string) => void; busy: boolean }) {
  // A Squads v4 or v3 multisig account is itself the thing to scan, and so is a row a controller card did not look up;
  // a row that was not looked up for the result's limits has nothing to try.
  const multisigAccount = gap.code === 'v4_multisig_account' || gap.code === 'v3_multisig_account';
  const hint = gap.code !== 'not_tried' && gap.code !== 'skipped' && gap.code !== 'on_card' && !multisigAccount;
  return (
    <>
      <p className={LINE}>{t(...gapLine(gap))}</p>
      {hint && <p className={LINE}>{t('ctlrScanHint')}</p>}
      {(multisigAccount || gap.code === 'on_card') && (
        <div>
          <Button size="sm" disabled={busy} onClick={() => onScan(address)}>
            {t(multisigAccount ? 'ctlrScan' : 'scan')}
          </Button>
        </div>
      )}
    </>
  );
}

/** The controller block of one program-derived authority (`authority.controller` or `authority.gap`). `onCard`: the
 *  card is the controller itself, so its role line and Scan button are left out. */
export function ControllerBlock({
  authority,
  onScan,
  busy,
  onCard = false,
}: {
  authority: NonNullable<Authority>;
  onScan: (addr: string) => void;
  busy: boolean;
  onCard?: boolean;
}) {
  const c = authority.controller;
  if (!c) return authority.gap ? (
    <div className="w-full space-y-1.5 pt-1">
      <GapLines gap={authority.gap} address={authority.address} onScan={onScan} busy={busy} />
    </div>
  ) : null;
  const role = onCard ? null : roleLine(c);
  const threshold = thresholdOf(c);
  const target = controllerAddress(c);
  return (
    <div className="w-full space-y-1.5 pt-1">
      {role && <p className={`${LINE} ${ROW}`}>{role}</p>}
      {threshold && <ThresholdFacts a={authority} c={threshold} />}
      {c.type === 'governance' && (
        <>
          <p className={`${LINE} ${ROW}`}>
            <span>{t('ctlrProgram')}</span>
            {chip(c.program)}
          </p>
          <p className={`${LINE} ${ROW}`}>
            <span>{t('ctlrRealm')}</span>
            {chip(c.realm)}
          </p>
          {!c.listed && <p className={LINE}>{t('ctlrNotListed')}</p>}
        </>
      )}
      {c.type === 'stake_pool' && (
        <>
          <p className={`${LINE} ${ROW}`}>
            <span>{t('ctlrProgram')}</span>
            {chip(c.program)}
          </p>
          <KeyLine label="rowManager" k={c.manager} />
          <KeyLine label="rowStaker" k={c.staker} />
          <p className={LINE}>{t('ctlrManagerNote')}</p>
          {c.poolMintMatches && <p className={LINE}>{t('ctlrPoolMint')}</p>}
          {c.mintAuthorityMatches && <p className={LINE}>{t('ctlrPoolMintAuthority')}</p>}
        </>
      )}
      <Found c={c} onCard={onCard} />
      {!onCard && target && (
        <div>
          <Button size="sm" disabled={busy} onClick={() => onScan(target)}>
            {t('ctlrScan')}
          </Button>
        </div>
      )}
    </div>
  );
}
