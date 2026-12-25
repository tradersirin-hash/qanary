import type { ReactNode } from 'react';
import { t, type Key } from '../copy';
import { ATLAS } from '../data/atlas';
import { TRACKER } from '../data/keys';
import { CANARY_CLUSTER, VAULT_CLUSTER } from '../lib/constants';
import { longDate } from '../lib/format';
import { Bell, Branch, FileText, Key as KeyIcon, Lock, Radar } from './icons';
import { Callout, Card, cn, DotList, Section } from './ui';

type Phase = 'live' | 'beta' | 'devnet' | 'paused';

const PHASE: Record<Phase, { label: Key; className: string }> = {
  live: { label: 'phaseLive', className: 'bg-safe/10 text-emerald-300 ring-safe/25' },
  beta: { label: 'phaseBeta', className: 'bg-white/5 text-fg-muted ring-white/15' },
  devnet: { label: 'phaseDevnet', className: 'bg-info/10 text-sky-300 ring-info/25' },
  paused: { label: 'phasePaused', className: 'bg-caution/10 text-orange-200 ring-caution/30' },
};

type Item = { phase: Phase; icon: ReactNode; title: Key; body: Key; vars?: Record<string, string | number> };

// What runs today, what runs as a closed beta (Watch) and what is paused. No launch dates.
const ITEMS: Item[] = [
  { phase: 'live', icon: <Radar className="h-5 w-5" />, title: 'roadScanTitle', body: 'roadScanBody' },
  {
    phase: 'live',
    icon: <Branch className="h-5 w-5" />,
    title: 'roadAtlasTitle',
    body: 'roadAtlasBody',
    vars: { protocols: ATLAS.totals.protocols, date: longDate(ATLAS.read_at) },
  },
  {
    phase: 'live',
    icon: <KeyIcon className="h-5 w-5" />,
    title: 'roadKeysTitle',
    body: 'roadKeysBody',
    vars: { programs: TRACKER.totals.programs.total, date: longDate(TRACKER.read_at) },
  },
  { phase: 'live', icon: <FileText className="h-5 w-5" />, title: 'roadCensusTitle', body: 'roadCensusBody' },
  { phase: 'beta', icon: <Bell className="h-5 w-5" />, title: 'roadWatchTitle', body: 'roadWatchBody' },
  {
    phase: CANARY_CLUSTER === 'mainnet' ? 'live' : 'devnet',
    icon: <img src="/qanary.svg" alt="" width={24} height={24} className="h-6 w-6 opacity-70" />,
    title: 'roadCanaryTitle',
    body: CANARY_CLUSTER === 'mainnet' ? 'roadCanaryBodyMainnet' : 'roadCanaryBody',
  },
  {
    phase: VAULT_CLUSTER === 'mainnet' ? 'live' : 'paused',
    icon: <Lock className="h-5 w-5" />,
    title: 'roadVaultTitle',
    body: VAULT_CLUSTER === 'mainnet' ? 'roadVaultBodyMainnet' : 'roadVaultBody',
  },
];

// What the work goes into now. No dates, and nothing here is a promise of a release.
const IN_PROGRESS: Key[] = ['roadWorkReview', 'roadWorkWeekly', 'roadWorkCensus', 'roadWorkBadge'];

const FUNDING: Key[] = ['fundingFree', 'fundingPrizes', 'fundingGrants', 'fundingNoPaid', 'fundingAggregates'];

function PhaseTag({ phase }: { phase: Phase }) {
  const p = PHASE[phase];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.14em] ring-1 ring-inset',
        p.className,
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {t(p.label)}
    </span>
  );
}

export function Roadmap() {
  return (
    <Section id="roadmap" eyebrow={t('modelEyebrow')} title={t('modelTitle')} sub={t('modelSub')}>
      <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {ITEMS.map((item, i) => {
          const live = item.phase === 'live';
          return (
            <li key={item.title} className="flex">
              <Card accent={live} className="flex w-full flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-fg-subtle">{String(i + 1).padStart(2, '0')}</span>
                  <PhaseTag phase={item.phase} />
                </div>
                {/* Only what runs live gets the canary-yellow tile; the rest stays muted. */}
                <div
                  className={cn(
                    'mt-4 grid h-11 w-11 place-items-center rounded-xl ring-1 ring-inset',
                    live ? 'bg-canary/10 text-canary ring-canary/25' : 'bg-white/5 text-fg-muted ring-white/10',
                  )}
                >
                  {item.icon}
                </div>
                <h2 className="mt-4 text-base font-semibold tracking-tight">{t(item.title)}</h2>
                <p className="mt-2 text-sm leading-6 text-fg-muted">{t(item.body, item.vars)}</p>
              </Card>
            </li>
          );
        })}
      </ol>

      <section aria-labelledby="work-title" className="mt-12">
        <h2 id="work-title" className="text-xl font-semibold tracking-tight">
          {t('roadWorkTitle')}
        </h2>
        <DotList className="mt-4 max-w-2xl text-sm leading-6 text-fg-muted" items={IN_PROGRESS.map((k) => t(k))} />
      </section>

      <section aria-labelledby="funding-title" className="mt-12">
        <h2 id="funding-title" className="text-xl font-semibold tracking-tight">
          {t('fundingTitle')}
        </h2>
        <DotList className="mt-4 max-w-2xl text-sm leading-6 text-fg-muted" items={FUNDING.map((k) => t(k))} />
        <Callout tone="info" title={t('fundingTokenTitle')} className="mt-5 max-w-2xl">
          {t('tokenNote')}
        </Callout>
      </section>
    </Section>
  );
}
