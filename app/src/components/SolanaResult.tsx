import { t, tOn, type Key } from '../copy';
import { SHOWN_TOKENS, VAULT_CLUSTER } from '../lib/constants';
import { amount, decimalText, short, usd } from '../lib/format';
import { solscan } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import type { Authority, SolanaReport, TokenValue } from '../lib/solana';
import { Coverage, DecidingMark, EvidenceTag, LockupLine, SourceLine, ValueBlock, VerdictAxes } from './Evidence';
import { AddressChip, Badge, Button, Callout, Card, ResultHeader, type Tone } from './ui';
import {
  actionPlan,
  authorityBadge,
  authorityCounts,
  CONTROL_LABEL,
  controlBadge,
  controlEvidence,
  coverageNotes,
  programAxes,
  rowEvidence,
  verdictOf,
  type RowEvidence,
} from './verdict';
import { SolanaActions } from './WalletHelp';

const BODY = 'text-sm leading-6 text-fg-muted';
const EYEBROW = 'font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle';
/** The USD value sits under the amount on phones and beside it from sm up, so long numbers never overflow. */
const USD = 'block text-xs text-fg-subtle sm:ml-2 sm:inline sm:text-sm';

/** What a delegate can move: its allowance, or the whole balance when the allowance exceeds it, at the Jupiter price
 *  when there is one. Nothing when it was not computed. */
function allowanceText(allowance: TokenValue): string | null {
  if (allowance.amountText === null) return null;
  // Exact, never rounded: a tiny allowance never reads as 0.
  const tokens = decimalText(allowance.amountText);
  const value = allowance.price === 'ok' && allowance.usd !== undefined ? usd(allowance.usd) : null;
  if (allowance.exceedsBalance) return value ? t('valAllowanceOverUsd', { amount: tokens, usd: value }) : t('valAllowanceOver', { amount: tokens });
  return value ? t('valAllowanceUsd', { amount: tokens, usd: value }) : t('valAllowance', { amount: tokens });
}

function AuthorityRow({
  label,
  authority,
  badge = authorityBadge(authority),
  showAddress = true,
  evidence,
  deciding = false,
  allowance,
}: {
  label: Key;
  authority: Authority | undefined;
  badge?: [Tone, Key];
  showAddress?: boolean;
  evidence?: RowEvidence;
  /** R11: this row's authority sets the header. */
  deciding?: boolean;
  /** Delegate rows: the most this delegate can move. */
  allowance?: TokenValue;
}) {
  const [tone, text] = badge;
  const multisig = authority?.multisig;
  // A threshold controller's m and n, or an SPL Token multisig's.
  const counts = authorityCounts(authority);
  const allowed = allowance && allowanceText(allowance);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3 first:border-t-0">
      <span className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
        {t(label)}
        {deciding && <DecidingMark />}
      </span>
      <span className="flex max-w-full flex-wrap items-center gap-2">
        {authority && showAddress && <AddressChip value={authority.address} href={solscan(authority.address)} />}
        <Badge tone={tone} label={text} vars={counts} />
      </span>
      {(evidence || allowed) && (
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
          {evidence && <EvidenceTag evidence={evidence} />}
          {allowed && <span className="text-xs leading-5 text-fg-muted">{allowed}</span>}
        </div>
      )}
      {multisig && (
        <div className="flex w-full flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-fg-subtle">{t('multisigSigners', counts)}</span>
          {multisig.signers.map((s, i) => (
            // A multisig may list the same signer twice; each slot counts on-chain.
            <span key={`${i}-${s.address}`} className="inline-flex max-w-full flex-wrap items-center gap-1.5">
              <AddressChip value={s.address} href={solscan(s.address)} />
              {s.kind === 'pda' && <Badge tone="warn" label="vPda" />}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The label of the row the axes describe, when one does: a controlled card's basis row, or a program's upgrade
 *  authority. */
function axisRow(report: SolanaReport, basisRow: number | null): Key | undefined {
  if (report.kind === 'controlled') return basisRow !== null ? report.rows[basisRow]?.label : undefined;
  if (report.kind === 'program') return report.control && report.control !== 'closed' && report.control !== 'builtin' ? 'upgradeAuthority' : undefined;
  return undefined;
}

export function SolanaResult({ report, onScan, busy }: { report: SolanaReport; onScan: (addr: string) => void; busy: boolean }) {
  const v = verdictOf(report);
  const plan = actionPlan(report, v);
  return (
    <Card>
      <ResultHeader
        title={report.kind === 'wallet' ? 'walletTitle' : report.kind === 'program' ? 'programTitle' : report.kind === 'account' ? 'accountTitle' : report.title}
        address={report.address}
        href={solscan(report.address)}
        tone={v.tone}
        verdict={CONTROL_LABEL[v.control]}
        vars={v.counts}
      />
      <VerdictAxes verdict={v} rowLabel={axisRow(report, v.basisRow)} />
      <SolanaActions plan={plan} />
      <CardBody report={report} decidingRow={v.decidingRow} onScan={onScan} busy={busy} />
      <Coverage ids={coverageNotes(report)} />
      <SourceLine read={report.read} />
    </Card>
  );
}

/** What each kind of result reads, below the verdict and the actions. */
function CardBody({
  report,
  decidingRow,
  onScan,
  busy,
}: {
  report: SolanaReport;
  decidingRow: number | null;
  onScan: (addr: string) => void;
  busy: boolean;
}) {
  if (report.kind === 'wallet') {
    const exposed = report.key === 'exposed';
    const empty = report.sol === 0 && report.tokens.length === 0;
    const hidden = report.tokens.length - SHOWN_TOKENS;
    return (
      <>
        <p className={`mt-4 ${BODY}`}>{t(exposed ? 'walletExposedBody' : 'walletPdaBody')}</p>
        {empty && report.tokensAvailable ? (
          <p className={`mt-4 ${BODY}`}>{t(exposed ? 'walletEmpty' : 'walletPdaEmpty')}</p>
        ) : (
          <div className="mt-5">
            <p className={EYEBROW}>{t(exposed ? 'atStake' : 'atAddress')}</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono text-3xl font-medium tabular-nums text-canary sm:text-4xl">
              {report.totalUsd !== undefined ? (
                <>
                  {(report.pricesPartial || !report.tokensAvailable) && (
                    <span className="font-sans text-base font-normal text-fg-muted">{t('atLeast')}</span>
                  )}
                  <span className="min-w-0 wrap-anywhere">{usd(report.totalUsd)}</span>
                </>
              ) : (
                <span className="min-w-0 wrap-anywhere">{`${amount(report.sol)} SOL`}</span>
              )}
            </p>
            {(!report.tokensAvailable || report.pricesFailed || report.symbolsFailed) && (
              <Callout tone="caution" className="mt-3">
                {!report.tokensAvailable && <p>{t('tokensUnavailable')}</p>}
                {report.pricesFailed && <p>{t(report.totalUsd !== undefined ? 'pricesFailed' : 'pricesUnavailable')}</p>}
                {report.symbolsFailed && <p>{t('symbolsUnavailable')}</p>}
              </Callout>
            )}
            <ul className="mt-4 divide-y divide-line text-sm">
              <li className="flex items-center justify-between gap-4 py-2.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/5 text-[10px] font-semibold text-fg-muted">
                    S
                  </span>
                  SOL
                </span>
                <span className="shrink-0 text-right font-mono tabular-nums text-fg">
                  {amount(report.sol)}
                  {report.solUsd !== undefined && <span className={USD}>{usd(report.solUsd)}</span>}
                </span>
              </li>
              {report.tokens.slice(0, SHOWN_TOKENS).map((tk) => (
                <li key={tk.mint} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="flex min-w-0 items-center gap-2" title={`${tk.name ?? ''} ${tk.mint}`.trim()}>
                    <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/5 text-[10px] font-semibold text-fg-muted">
                      {(tk.symbol ?? '?')[0]}
                    </span>
                    <span className="truncate">{tk.symbol ?? <span className="font-mono">{short(tk.mint)}</span>}</span>
                    {tk.verified === false && <Badge tone="muted" label="unverified" />}
                  </span>
                  <span className="shrink-0 text-right font-mono tabular-nums text-fg">
                    {amount(tk.uiAmount)}
                    <span className={USD}>{tk.usd !== undefined ? usd(tk.usd) : t('priceNA')}</span>
                  </span>
                </li>
              ))}
            </ul>
            {hidden > 0 && <p className="mt-2 text-xs text-fg-subtle">{t('moreTokens', { n: hidden })}</p>}
            {report.pricesPartial && report.totalUsd !== undefined && !report.pricesFailed && (
              <p className="mt-2 text-xs text-fg-subtle">{t('pricesPartial')}</p>
            )}
          </div>
        )}
        {exposed && !empty && (
          <p className="mt-5 border-t border-line pt-4 text-sm text-fg-muted">
            {t('bridgeVault')}{' '}
            <Link to={PATHS.vault} className="font-medium text-canary hover:underline">
              {tOn(VAULT_CLUSTER, 'bridgeVaultLink')} <span aria-hidden>→</span>
            </Link>
          </p>
        )}
      </>
    );
  }

  if (report.kind === 'program') {
    const control = report.control;
    return (
      <>
        {control !== 'closed' && control !== 'builtin' && (
          <div className="mt-4">
            <AuthorityRow label="upgradeAuthority" authority={control} evidence={controlEvidence(control)} />
          </div>
        )}
        <p className={`mt-3 ${BODY}`}>{t(programAxes(report.control).body)}</p>
      </>
    );
  }

  if (report.kind === 'controlled') {
    return (
      <>
        {report.value && <ValueBlock value={report.value} />}
        {/* Before the body, whose colon leads into the rows: the rows hold each authority once the account is thawed. */}
        {report.frozen && <p className={`mt-4 ${BODY}`}>{t('tokenFrozen')}</p>}
        <p className={`mb-3 mt-4 ${BODY}`}>{t(report.body)}</p>
        {report.rows.map((row, i) => (
          <AuthorityRow
            key={row.label}
            label={row.label}
            authority={row.authority}
            showAddress={row.label !== 'rowSigners'}
            evidence={rowEvidence(row.authority)}
            deciding={i === decidingRow}
            allowance={row.allowance}
          />
        ))}
        {report.lockup && <LockupLine lockup={report.lockup} />}
        {report.sol !== undefined && report.sol > 0 && <p className="mt-3 font-mono text-sm tabular-nums text-fg-muted">{amount(report.sol)} SOL</p>}
        {(report.scanTarget || report.mintTarget) && (
          <div className="mt-4 flex flex-wrap gap-2">
            {report.scanTarget && (
              <Button variant="primary" size="sm" disabled={busy} onClick={() => onScan(report.scanTarget!)}>
                {t('scanOwner')}
              </Button>
            )}
            {report.mintTarget && (
              <Button size="sm" disabled={busy} onClick={() => onScan(report.mintTarget!)}>
                {t('scanMint')}
              </Button>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <p className={`mt-4 ${BODY}`}>{t('accountBody')}</p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="text-sm text-fg-muted">{t('ownerProgram')}</span>
        <AddressChip value={report.owner} href={solscan(report.owner)} />
      </div>
      <AuthorityRow
        label="ownerUpgrade"
        authority={report.ownerControl === 'closed' || report.ownerControl === 'builtin' ? null : report.ownerControl}
        badge={controlBadge(report.ownerControl)}
        evidence={controlEvidence(report.ownerControl)}
      />
    </>
  );
}
