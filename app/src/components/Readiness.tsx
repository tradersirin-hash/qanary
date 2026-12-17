import { t } from '../copy';
import { CENSUS, TOKEN_TABLE, type CensusTable } from '../data/readiness';
import { REPO_URL } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import { HOW_WE_KNOW } from './HowWeKnow';
import { ArrowUpRight } from './icons';
import { Callout, Card, cn, DotList, rich, Section, Stat, StatGrid } from './ui';
import { WhatChanged } from './WhatChanged';

const H2 = 'text-2xl font-semibold tracking-[-0.037em]';
const PROSE = 'max-w-3xl text-sm leading-6 text-fg-muted';
const EXTERNAL = 'inline-flex items-center gap-1 font-medium text-canary hover:underline';

/**
 * One census table, as the report has it. It scrolls inside its own box, so a phone never scrolls the page sideways.
 * The box is `relative` so it is the containing block of the hidden header qualifiers (`sr-only` is absolutely
 * positioned): without it they sit outside the scroll box and widen the whole page on a phone.
 */
function CensusTableView({ table, id, note }: { table: CensusTable; id: string; note?: string }) {
  const align = (k: number) => table.numeric.includes(k) && 'text-right';
  // A header the table repeats (the token table's two "Value" columns) gets a hidden qualifier from the column before
  // it ("Mint authority: tokens" gives "mint authority"), so a screen reader can tell the columns apart.
  const qualifier = (k: number) =>
    k > 0 && table.head.indexOf(table.head[k]) !== table.head.lastIndexOf(table.head[k]) ? table.head[k - 1].split(':')[0].toLowerCase() : null;
  return (
    <div>
      <h2 id={id} className="text-base font-semibold tracking-tight">
        {table.title}
      </h2>
      <div
        role="region"
        aria-labelledby={id}
        tabIndex={0}
        className="relative mt-3 overflow-x-auto rounded-card border border-line bg-panel focus:outline-hidden focus-visible:ring-2 focus-visible:ring-canary/40"
      >
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line">
              {table.head.map((cell, k) => (
                <th
                  key={k}
                  scope="col"
                  className={cn('px-4 py-3 align-bottom font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-fg-subtle', align(k))}
                >
                  {cell}
                  {qualifier(k) && <span className="sr-only">{` (${qualifier(k)})`}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60">
            {table.rows.map((row) => (
              <tr key={row[0]} className={row[0] === 'Total' ? 'font-semibold text-fg' : 'text-fg-muted'}>
                {row.map((cell, k) =>
                  k === 0 ? (
                    <th key={k} scope="row" className="px-4 py-3 text-left align-top font-medium text-fg">
                      {cell}
                    </th>
                  ) : (
                    <td key={k} className={cn('px-4 py-3 align-top tabular-nums', align(k))}>
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className={cn('mt-3', PROSE)}>{note}</p>}
    </div>
  );
}

/** Census #1 in aggregates only: no protocol, token or address appears on this page (Readiness.test.tsx checks it). */
export function Readiness() {
  const c = CENSUS;
  const of = (n: number, total: number) => t('censusOf', { n, total });
  return (
    <Section
      id="readiness"
      eyebrow={t('censusEyebrow')}
      title={t('censusTitle')}
      sub={t('censusSub', { programs: c.programs, protocols: c.protocols, tokens: c.tokens, readAt: c.readAt, slot: c.slot })}
    >
      <WhatChanged />

      <h2 className={H2}>{t('censusSummaryTitle')}</h2>
      {/* Five cells: in two columns the last one spans the row, so the grid's divider color never shows as an empty cell. */}
      <StatGrid className="mt-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label={t('censusStatPrograms')} value={of(c.upgradeable, c.programs)} foot={t('censusFootUpgradeable')} />
        <Stat label={t('censusStatProtocols')} value={of(c.protocolsNoTimeLock, c.protocols)} foot={t('censusFootNoTimeLock')} />
        <Stat label={t('censusStatTokens')} value={of(c.mintAuthority, c.tokens)} foot={t('censusFootMint', { value: c.mintAuthorityValue })} />
        <Stat label={t('censusStatTokens')} value={of(c.singleKeyMint, c.tokens)} foot={t('censusFootSingleKey', { value: c.singleKeyMintValue })} />
        <Stat
          label={t('censusStatMultisigs')}
          value={String(c.multisigs)}
          foot={t('censusFootMultisigs')}
          className="sm:col-span-2 lg:col-span-1"
        />
      </StatGrid>
      <p className={cn('mt-4', PROSE)}>{t('censusScope', { tvl: c.protocolsTvl, value: c.tokensValue })}</p>
      <Callout tone="info" className="mt-6 max-w-3xl">
        {t('censusContext')}
      </Callout>

      <div className="mt-12 space-y-10">
        {c.tables.map((table, i) => (
          <CensusTableView
            key={table.title}
            table={table}
            id={`census-table-${i + 1}`}
            note={
              table.title === TOKEN_TABLE
                ? t('censusMintNote', { single: c.singleKeyMint, direct: c.singleKeyMintDirect, multisig: c.singleKeyMintMultisig })
                : undefined
            }
          />
        ))}
      </div>
      <p className={cn('mt-6', PROSE)}>
        {rich('censusEvidence', {
          link: (
            <Link to={`${PATHS.how}#${HOW_WE_KNOW}`} className="font-medium text-canary hover:underline">
              {t('knowTitle')}
            </Link>
          ),
        })}
      </p>

      <h2 className={cn('mt-12', H2)}>{t('censusLimitsTitle')}</h2>
      <DotList
        className={cn('mt-4', PROSE)}
        items={[
          t('censusLimitSnapshot', { slot: c.slot }),
          t('censusLimitCoverage', { protocols: c.protocols, tokens: c.tokens }),
          t('censusLimitTvl'),
          t('censusLimitInferred'),
          t('censusLimitTiming'),
        ]}
      />

      <Card className="mt-12 max-w-3xl">
        <h2 className="text-base font-semibold tracking-tight">{t('censusReportTitle')}</h2>
        <p className="mt-3 text-sm">
          {REPO_URL ? (
            <a href={`${REPO_URL}/blob/main/${c.doc}`} target="_blank" rel="noreferrer" className={EXTERNAL}>
              {t('censusReportLink')}
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              <span className="sr-only"> {t('opensNewTab')}</span>
            </a>
          ) : (
            <span className="font-mono text-xs text-fg-muted">{c.doc}</span>
          )}
        </p>
        <p className="mt-5 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle">{t('censusHashLabel')}</p>
        <code className="mt-1.5 block break-all font-mono text-xs text-fg">{c.sha256}</code>
        <p className="mt-2 text-xs leading-5 text-fg-subtle">
          {t('censusHashNote')}{' '}
          {REPO_URL && (
            <a href={`${REPO_URL}/blob/main/${c.doc}#reproduce`} target="_blank" rel="noreferrer" className={EXTERNAL}>
              {t('censusHashLink')}
              <ArrowUpRight className="h-3 w-3 shrink-0" />
              <span className="sr-only"> {t('opensNewTab')}</span>
            </a>
          )}
        </p>
        <p className="mt-4 text-sm leading-6 text-fg-muted">{t('censusRerun', { slot: c.slot })}</p>
      </Card>
    </Section>
  );
}
