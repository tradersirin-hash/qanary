import { Fragment, useId } from 'react';
import { t, type Key } from '../copy';
import { RECORD } from '../data/qday';
import { bigintText, decimalText, usd, utcMinute } from '../lib/format';
import type { Lockup, ReadInfo, TokenValue } from '../lib/solana';
import { Link, PATHS } from '../lib/router';
import { ArrowRight, Check, Info } from './icons';
import type { ControllerFacts } from './report';
import { Quorum } from './ReportHead';
import { Callout, cn, DotList } from './ui';
import {
  CONTROL_LABEL,
  COVERAGE_LINE,
  EVIDENCE_LABEL,
  QUANTUM_LINE,
  QUANTUM_WORD,
  sourceParts,
  timeLockLine,
  type CardVerdict,
  type CoverageId,
  type RowEvidence,
} from './verdict';

// The parts of a Solana result that state how it was read and what it does not cover. Every level, mark and note
// is visible text; colour and glyphs only repeat it.

const BODY = 'text-sm leading-6 text-fg-muted';
const EYEBROW = 'font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle';

/** "verified on-chain", "verified on-chain · controller verified on-chain", "verified on-chain · controller not
 *  identified" or "not read". The check glyph appears only when everything the tag names was verified. */
export function EvidenceTag({ evidence }: { evidence: RowEvidence }) {
  const level = t(EVIDENCE_LABEL[evidence.level]);
  const text = evidence.controller ? `${level} · ${t('evController', { level: t(EVIDENCE_LABEL[evidence.controller]) })}` : level;
  const Glyph = evidence.level === 'verified' && (evidence.controller === null || evidence.controller === 'verified') ? Check : Info;
  return (
    <span className="inline-flex max-w-full items-center gap-1 text-xs text-fg-muted">
      <Glyph className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
      <span className="min-w-0">{text}</span>
    </span>
  );
}

/** The R11 mark on the row whose authority sets the header. */
export function DecidingMark() {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-fg ring-1 ring-inset ring-line-strong">
      {t('setsVerdict')}
    </span>
  );
}

/** The two axes, each in its own panel: who controls it, with the controller's time lock, and its quantum exposure. The
 *  Today line has a smaller panel under the second one. */
export function VerdictAxes({ verdict, rowLabel, controller }: { verdict: CardVerdict; rowLabel?: Key; controller?: ControllerFacts | null }) {
  const { counts, today } = verdict;
  const lines: [Key, string | number][] = [
    ...(controller ? [['repController', controller.name] as [Key, string]] : []),
    ...(counts ? [['repApprovals', t('censusOf', { n: counts.m, total: counts.n })] as [Key, string]] : []),
    ...(controller && controller.voters !== null ? [['repVoting', controller.voters] as [Key, number]] : []),
    ...(controller ? [['repMembers', controller.members] as [Key, number]] : []),
    ...(verdict.timeLock ? [['axisTimeLock', t(...timeLockLine(verdict.timeLock))] as [Key, string]] : []),
  ];
  const word = QUANTUM_WORD[verdict.quantum];
  return (
    <dl className="q-duo">
      <div className={cn('q-panel', today && 'row-span-2')}>
        <dt className="q-h2">{t('axisControl')}</dt>
        <dd>
          <p className="q-feature">
            {rowLabel && <span className="block text-sm font-medium tracking-normal text-fg-muted">{t(rowLabel)}: </span>}
            {t(CONTROL_LABEL[verdict.control], counts)}
          </p>
          {counts && <Quorum {...counts} />}
          <EvidenceTag evidence={verdict.evidence} />
          {lines.length > 0 && (
            <ul className="q-lines mt-2">
              {lines.map(([label, value]) => (
                <li key={label}>
                  <span>{t(label)}</span>
                  <b>{value}</b>
                </li>
              ))}
            </ul>
          )}
          {counts && <p className="q-note mt-4">{t('repMarks')}</p>}
        </dd>
      </div>
      <div className="q-panel">
        <dt className="q-h2">{t('axisQuantum')}</dt>
        <dd>
          <p className={cn('q-feature', word === 'repEd25519' && 'q-gold')}>{t(word)}</p>
          <p className="text-[15px] leading-7 text-fg-muted">{t(QUANTUM_LINE[verdict.quantum], verdict.keys !== undefined ? { k: verdict.keys } : undefined)}</p>
          <Link to={PATHS.qday} className="q-link mt-5">
            {t('repMigration')} <ArrowRight />
          </Link>
        </dd>
      </div>
      {today && (
        <div className="q-panel">
          <dt className={EYEBROW}>{t('axisToday')}</dt>
          <dd className={`mt-2 ${BODY}`}>{t(today, { bits: RECORD.bits, target: RECORD.targetBits })}</dd>
        </div>
      )}
    </dl>
  );
}

/** A mint's supply or a token account's balance, at the Jupiter price when there is one. */
export function ValueBlock({ value }: { value: TokenValue }) {
  const supply = value.scope === 'supply';
  const note: Key | null =
    value.price === 'ok'
      ? supply
        ? 'valSupplyNote'
        : 'valBalanceNote'
      : value.price === 'none'
        ? 'valNoPrice'
        : value.price === 'not_computed'
          ? 'valNotComputed'
          : null;
  return (
    <div className="mt-5">
      <p className={EYEBROW}>{t(supply ? 'valSupplyTitle' : 'valBalanceTitle')}</p>
      {value.price === 'ok' && value.usd !== undefined && (
        <p className="mt-1 min-w-0 font-mono text-2xl font-medium tabular-nums text-fg wrap-anywhere">{usd(value.usd)}</p>
      )}
      {value.amountText !== null && (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 font-mono text-sm tabular-nums text-fg-muted wrap-anywhere">{t('valTokens', { amount: decimalText(value.amountText) })}</span>
          <EvidenceTag evidence={{ level: 'verified', controller: null }} />
        </p>
      )}
      {note && <p className="mt-2 text-xs leading-5 text-fg-subtle">{t(note)}</p>}
      {value.price === 'failed' && (
        <Callout tone="caution" className="mt-3">
          <p>{t('valPriceFailed')}</p>
        </Callout>
      )}
    </div>
  );
}

/** When a stake account's lockup ends, by date, by epoch or both, and whether it is still in force. */
export function lockupText(lockup: Lockup): string {
  const byDate = lockup.unixTimestamp > 0n;
  const byEpoch = lockup.epoch > 0n;
  // Number() of a far-future timestamp is not a representable date: the line then gives the raw unix time.
  const date = utcMinute(Number(lockup.unixTimestamp) * 1000) ?? t('unixTime', { n: String(lockup.unixTimestamp) });
  const vars = { date, epoch: bigintText(lockup.epoch), current: bigintText(lockup.currentEpoch) };
  const key: Key =
    byDate && byEpoch
      ? lockup.inForce
        ? 'lockupUntilBoth'
        : 'lockupEndedBoth'
      : byEpoch
        ? lockup.inForce
          ? 'lockupUntilEpoch'
          : 'lockupEndedEpoch'
        : lockup.inForce
          ? 'lockupUntil'
          : 'lockupEnded';
  return t(key, vars);
}

export function LockupLine({ lockup }: { lockup: Lockup }) {
  return <p className={`mt-3 ${BODY}`}>{lockupText(lockup)}</p>;
}

/** What this result does not cover (X1-1, X2-1). Nothing when every note is off. */
export function Coverage({ ids }: { ids: CoverageId[] }) {
  const id = useId();
  if (ids.length === 0) return null;
  return (
    <section aria-labelledby={id} className="q-panel">
      <h2 id={id} className="q-h2">
        {t('covTitle')}
      </h2>
      <DotList dense className="mt-4 text-[13px] leading-5 text-fg-muted" items={ids.map((c) => t(COVERAGE_LINE[c]))} />
    </section>
  );
}

/** Read-only · Solana mainnet · slot … · time in UTC · RPC host · Jupiter. Never the RPC's URL or key. */
export function SourceLine({ read }: { read: ReadInfo }) {
  const parts = sourceParts(read);
  return (
    <p className="mt-5 border-t border-line pt-3 text-[11px] text-fg-subtle wrap-anywhere">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          {part.dateTime ? <time dateTime={part.dateTime}>{part.text}</time> : part.text}
        </Fragment>
      ))}
    </p>
  );
}
