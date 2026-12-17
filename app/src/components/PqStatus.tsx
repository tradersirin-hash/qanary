import { t } from '../copy';
import { CHECKED, HARDWARE, ODDS, OTHER_CHAINS, RECORD, SOLANA_STATUS, type Entry } from '../data/qday';
import { longDate } from '../lib/format';
import { PqChain } from './PqChain';
import { PqDashboard } from './PqDashboard';
import { Callout, Card, Part, Section, SourceLink } from './ui';

const VARS = { bits: RECORD.bits, target: RECORD.targetBits, value: ODDS.value };

/** A dated list: each entry's date, its text and a link to its source. */
function Timeline({ entries }: { entries: Entry[] }) {
  return (
    <ol className="relative ml-1 border-l border-line-strong pl-5">
      {entries.map((e) => (
        <li key={e.text} className="relative mb-5 last:mb-0">
          {/* Centered on the 1px rule, 21px to its left. */}
          <span aria-hidden className="absolute -left-[25.5px] top-1.5 h-2.5 w-2.5 rounded-full bg-fg-subtle" />
          <p className="font-mono text-[11px] tabular-nums text-fg-subtle">{e.date}</p>
          <p className="text-sm leading-6 text-fg-muted">
            {t(e.text, VARS)} <SourceLink url={e.url} />
          </p>
        </li>
      ))}
    </ol>
  );
}

/** What others state about the move to post-quantum signatures: dated, sourced facts only, with no prediction. */
export function PqStatus() {
  return (
    <div className="mt-6 space-y-6">
      <Card>
        <h3 className="mb-4 text-base font-semibold tracking-tight">{t('pqSolanaTitle')}</h3>
        <Timeline entries={SOLANA_STATUS} />
        <Callout tone="info" title={t('pqGapTitle')} className="mt-5">
          {t('pqGap')}
        </Callout>
      </Card>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <h3 className="mb-4 text-base font-semibold tracking-tight">{t('pqOtherTitle')}</h3>
          <Timeline entries={OTHER_CHAINS} />
        </Card>
        <Card>
          <h3 className="mb-4 text-base font-semibold tracking-tight">{t('pqHardwareTitle')}</h3>
          <Timeline entries={HARDWARE} />
          <p className="mt-4 text-xs leading-5 text-fg-subtle">{t('pqNoDate')}</p>
        </Card>
      </div>
    </div>
  );
}

/** The /qday page: what Qanary reads from the chain, then what the sources state. */
export function QdayPage() {
  return (
    <Section id="qday" eyebrow={t('qdayEyebrow')} title={t('qdayTitle')} sub={t('qdaySub', { date: longDate(CHECKED) })}>
      <PqDashboard />
      <PqChain />
      <Part id="qday-sources" title={t('migSourcesTitle')} sub={t('migSourcesSub')}>
        <PqStatus />
      </Part>
    </Section>
  );
}
