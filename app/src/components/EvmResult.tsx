import type { ReactNode } from 'react';
import { t, type Key } from '../copy';
import type { EvmChainResult, EvmOverall, EvmReport } from '../lib/evm';
import { amount } from '../lib/format';
import { etherscan } from '../lib/links';
import { ReportHead } from './ReportHead';
import { Badge, type Tone } from './ui';
import { EvmWalletHelp } from './WalletHelp';

const overallView: Record<EvmOverall, [Tone, Key, Key]> = {
  exposed: ['bad', 'vExposed', 'evmExposedBody'],
  notSeen: ['warn', 'vNotSeen', 'evmNotSeenBody'],
  contract: ['info', 'vContract', 'evmContractBody'],
  unknown: ['muted', 'vUnknown', 'evmUnknownBody'],
};

function rowBadge(c: EvmChainResult, overall: EvmOverall): [Tone, Key] | null {
  if (c.error || !c.status) return null;
  if (c.status === 'contract') return ['info', 'vContract'];
  // The same key is exposed everywhere once it signs on any chain.
  if (c.status === 'exposed' || c.status === 'delegated' || overall === 'exposed') return ['bad', 'vExposed'];
  return ['warn', 'vNotSeen'];
}

const TH = 'pb-2 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle';
const NUM = 'py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-fg';

export function EvmResult({ report, actions }: { report: EvmReport; actions?: ReactNode }) {
  const [tone, verdict, body] = overallView[report.overall];
  return (
    <>
      <ReportHead eyebrow="repEvm" title={t('evmTitle')} address={report.address} href={etherscan(report.address)} tone={tone} verdict={verdict} actions={actions} />
      <div className="q-duo items-start">
        <section aria-labelledby="evm-exposure" className="q-panel">
          <h2 id="evm-exposure" className="q-h2">
            {t('axisQuantum')}
          </h2>
          <p className="q-feature">{t(verdict)}</p>
          <p className="text-sm leading-6 text-fg-muted">{t(body)}</p>
          {report.overall === 'exposed' && <EvmWalletHelp />}
        </section>
        <section aria-labelledby="evm-evidence" className="q-panel">
          <h2 id="evm-evidence" className="q-h2">
            {t('repEvidence')}
          </h2>
          <div className="mt-5 overflow-x-auto" tabIndex={0} role="region" aria-label={t('evmTableCaption')}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t('evmTableCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={TH}>
                    {t('colChain')}
                  </th>
                  <th scope="col" className={`${TH} hidden sm:table-cell`}>
                    {t('colStatus')}
                  </th>
                  <th scope="col" className={`${TH} text-right`}>
                    {t('colBalance')}
                  </th>
                  <th scope="col" className={`${TH} hidden text-right sm:table-cell`}>
                    {t('colNonce')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.chains.map((c) => {
                  const badge = rowBadge(c, report.overall);
                  const status = badge ? <Badge tone={badge[0]} label={badge[1]} /> : <span className="text-xs text-fg-subtle">{t('rpcError')}</span>;
                  return (
                    <tr key={c.chainId} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-3">
                        {c.explorer ? (
                          <a href={`${c.explorer}/address/${report.address}`} target="_blank" rel="noreferrer" className="text-fg hover:text-canary">
                            {c.name}
                          </a>
                        ) : (
                          c.name
                        )}
                        {/* A phone has no room for a third column, so the status stands under the chain. */}
                        <span className="mt-1.5 block sm:hidden">{status}</span>
                      </td>
                      <td className="hidden py-2.5 pr-3 sm:table-cell">{status}</td>
                      <td className={NUM}>{c.balance !== undefined ? `${amount(Number(c.balance))} ${c.symbol}` : '–'}</td>
                      <td className={`${NUM} hidden pl-3 sm:table-cell`}>{c.nonce ?? '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-5 space-y-1 border-t border-line pt-3 text-[11px] text-fg-subtle">
            <p>{t('srcEvm', { chains: report.chains.map((c) => c.name).join(', ') })}</p>
            <p>{t('evmNativeNote')}</p>
          </div>
        </section>
      </div>
    </>
  );
}
