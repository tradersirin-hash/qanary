import { t } from '../copy';
import { HARDWARE, ODDS, OTHER_CHAINS, RECORD, SOLANA_STATUS, type Entry } from '../data/qday';
import { Callout, Card, Section, SourceLink } from './ui';

const VARS = { bits: RECORD.bits, target: RECORD.targetBits, value: ODDS.value };

/** A dated list: each entry's date, its text and a link to its source. */
function Timeline({ entries }: { entries: Entry[] }) {
  return (
    <ol className="relative ml-1 border-l border-line-strong pl-5">
      {entries.map((e) => (
        <li key={e.url + e.date} className="relative mb-5 last:mb-0">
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

/** Where the move to post-quantum signatures stands: dated, sourced facts only, with no prediction. */
export function PqStatus() {
  return (
    <div className="space-y-6">
      <Card>
        <h2 className="mb-4 text-base font-semibold tracking-tight">{t('pqSolanaTitle')}</h2>
        <Timeline entries={SOLANA_STATUS} />
        <Callout tone="info" title={t('pqGapTitle')} className="mt-5">
          {t('pqGap')}
        </Callout>
      </Card>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-base font-semibold tracking-tight">{t('pqOtherTitle')}</h2>
          <Timeline entries={OTHER_CHAINS} />
        </Card>
        <Card>
          <h2 className="mb-4 text-base font-semibold tracking-tight">{t('pqHardwareTitle')}</h2>
          <Timeline entries={HARDWARE} />
          <p className="mt-4 text-xs leading-5 text-fg-subtle">{t('pqNoDate')}</p>
        </Card>
      </div>
    </div>
  );
}

/** The /qday page: the migration status under its title. */
export function QdayPage() {
  return (
    <Section id="qday" index="04" eyebrow={t('qdayEyebrow')} title={t('qdayTitle')} sub={t('qdaySub')}>
      <PqStatus />
    </Section>
  );
}
