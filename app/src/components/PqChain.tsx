import type { ReactNode } from 'react';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { PQ, type Answers } from '../data/pq';
import { PLAN_HISTORY, PLANS, searchDays, type PlanSearch } from '../data/pq-plans';
import { ANZA_REGISTRY_URL, CHECKED, REGISTRY_SPEC_URL } from '../data/qday';
import { longDate } from '../lib/format';
import { REGISTRY_URL, REPO_URL } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import { Badge, cn, DotList, ExternalLink, INLINE_LINK, NOTE, Part, PROSE, rich, SourceLink, Stat, StatGrid, StatusRow } from './ui';

const H3 = 'mt-8 text-sm font-semibold tracking-tight text-fg';
const ROWS = 'mt-3 divide-y divide-line/60 rounded-card border border-line bg-panel';

const RELATED = { blueshift: 'https://quantum.blueshift.gg', pqtracker: 'https://pqtracker.xyz', defillama: 'https://defillama.com/quantum-readiness' };

const slotText = (slot: number) => slot.toLocaleString('en-US');

/** How an answer is known: the label, then the slot, the source or the day of the search. A slot and a source have their date. */
function Evidence({ children, label }: { label: 'migRead' | 'migStated' | 'migSearched'; children: ReactNode }) {
  return (
    <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-subtle">
      <Badge tone={label === 'migRead' ? 'info' : 'muted'} label={label} />
      {children}
    </span>
  );
}

const Read = () => <Evidence label="migRead">{t('migReadAt', { date: longDate(PQ.read_at), slot: slotText(PQ.slot) })}</Evidence>;
const Stated = ({ urls }: { urls: string[] }) => (
  <Evidence label="migStated">
    <span>
      {t('migCheckedAt', { date: longDate(CHECKED) })}{' '}
      {urls.map((url) => (
        <SourceLink key={url} url={url} />
      ))}
    </span>
  </Evidence>
);

/** What a search found, as one entry of the line with the earlier ones: its day, for how many protocols it found a plan, and how many it could read. */
const searchText = ({ searched_at, plan_published: n, protocols, not_searched }: PlanSearch) =>
  t(n === 0 ? 'migPlanEarlierNone' : 'migPlanEarlierFound', { date: longDate(searched_at), n, searched: protocols - not_searched });

/** "Plan published": the last search and, from the second one on, the results of those before it, oldest first. */
export function PlanRow({ last, earlier }: { last: PlanSearch; earlier: PlanSearch[] }) {
  return (
    <StatusRow label={t('migPlan')} about={t('migPlanAbout')} value={t('migPlanValue')}>
      {t('migPlanNote', { n: last.protocols - last.not_searched, total: last.protocols })}
      {last.open_proposals ? ` ${t('migPlanOpen', { n: last.open_proposals })}` : null}
      <Evidence label="migSearched">{searchDays(last)}</Evidence>
      {earlier.length > 0 && <span className="mt-1 block text-fg-subtle">{t('migPlanEarlier', { list: earlier.map(searchText).join('; ') })}</span>}
    </StatusRow>
  );
}

/** For the programs of the Atlas, which kinds of keys can approve an upgrade and how far those keys have moved. Counts from
 *  data/pq.json, and for published plans from data/pq-plans.json: it names no protocol, program or multisig, adds no steps
 *  together and rates nothing. PqChain.test.tsx fails when a new read or search changes an answer that these sentences state. */
export function PqChain() {
  const { programs: n, keys, multisigs, steps } = PQ;
  const of = (part: number) => t('censusOf', { n: part, total: n.total });
  const others = (step: Answers) => ({ unknown: step.not_determined, none: step.does_not_apply });
  return (
    <Part
      id="qday-chain"
      className=""
      title={t('migTitle', { programs: n.total })}
      sub={rich('migSub', {
        programs: n.total,
        protocols: ATLAS.totals.protocols,
        atlas: (
          <Link to={PATHS.atlas} className={INLINE_LINK}>
            {t('navAtlas')}
          </Link>
        ),
      })}
    >
      <h3 className={H3}>{t('migWho')}</h3>
      <StatGrid className="mt-3 grid-cols-2 lg:grid-cols-4">
        <Stat label={t('migEd')} value={of(n.ed25519_keys)} foot={t('migEdFoot')} />
        <Stat label={t('migUnknown')} value={of(n.not_determined)} foot={t('migUnknownFoot')} />
        <Stat label={t('migNoKey')} value={of(n.no_key)} foot={t('migNoKeyFoot')} />
        <Stat label={t('atlasKeysPq')} value={t('atlasKeysPqNone')} foot={t('migPqFoot', { n: keys.pq_account, total: keys.total })} />
      </StatGrid>
      <p className={NOTE}>
        <Read />
      </p>

      <h3 className={H3}>{t('migSteps')}</h3>
      <p className={cn('mt-1', PROSE)}>{t('migStepsNote')}</p>
      <dl className={ROWS}>
        <StatusRow label={t('migKnown')} about={t('migKnownAbout')} value={t('migYes', { n: steps.keys_known.yes, total: n.total })}>
          {t('migKnownNote', others(steps.keys_known))}
          <Read />
        </StatusRow>
        <PlanRow last={PLANS} earlier={PLAN_HISTORY.slice(0, -1)} />
        <StatusRow label={t('migBackup')} about={t('migBackupAbout')} value={t('migBackupValue')}>
          {t('migBackupNote')}
          <Stated urls={[REGISTRY_URL]} />
        </StatusRow>
        <StatusRow label={t('migAdded')} about={t('migAddedAbout')} value={t('migNo', { n: steps.post_quantum_signer_added.no, total: n.total })}>
          {keys.other_address === 0 ? t('atlasKeysPqNoneNote') : t('migAddedOther', { ed: keys.ed25519_key, total: keys.total })}{' '}
          {t('migAddedNote', others(steps.post_quantum_signer_added))}
          <Read />
        </StatusRow>
        <StatusRow label={t('migRemoved')} about={t('migRemovedAbout')} value={t('migNo', { n: steps.ed25519_keys_removed.no, total: n.total })}>
          {t('migRemovedNote', others(steps.ed25519_keys_removed))}
          <Read />
        </StatusRow>
      </dl>

      <h3 className={H3}>{t('migNetwork')}</h3>
      <dl className={ROWS}>
        <StatusRow label={t('migStop')} about={t('migStopAbout')} value={t('migStopValue')}>
          {t('migStopNote')}
          <Stated urls={[REGISTRY_SPEC_URL, ANZA_REGISTRY_URL]} />
        </StatusRow>
      </dl>

      <h3 className={H3}>{t('censusLimitsTitle')}</h3>
      <DotList
        className={cn('mt-2', PROSE)}
        items={[
          t('migLimitBehind', { n: multisigs.config_authority.other_address, total: multisigs.total }),
          t('migLimitHolder'),
          t('migLimitSnapshot', { date: longDate(PQ.read_at), slot: slotText(PQ.slot), atlasDate: longDate(ATLAS.read_at), atlasSlot: slotText(PQ.atlas_slot) }),
          rich('migRelated', {
            date: longDate(CHECKED),
            ...Object.fromEntries(Object.entries(RELATED).map(([name, url]) => [name, <ExternalLink href={url}>{new URL(url).host}</ExternalLink>])),
          }),
        ]}
      />
      {REPO_URL && (
        <p className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <ExternalLink href={`${REPO_URL}/blob/main/docs/pq-migration.md`}>{t('atlasMethodLink')}</ExternalLink>
          <ExternalLink href={`${REPO_URL}/blob/main/app/scripts/pq-migration.mjs`}>{t('atlasScriptLink')}</ExternalLink>
        </p>
      )}
    </Part>
  );
}
