import type { ReactNode } from 'react';
import { t } from '../copy';
import { ATLAS, GROUPS, protocolsOn, type Protocol } from '../data/atlas';
import type { Period } from '../data/history';
import { ISSUES, type IssuePq } from '../data/weekly';
import { FEED_PATH } from '../feed';
import { longDate } from '../lib/format';
import { botUrl, REPO_URL, SITE_URL, solscan, WATCH_BOT } from '../lib/links';
import { issuePath, Link, PATHS, protocolPath, useSlug } from '../lib/router';
import { programBehind, runnerOf } from './atlasFacts';
import { ChangeRows, ProgramLink, programOf } from './ChangeRecords';
import { CopyLink } from './CopyLink';
import { ArrowRight } from './icons';
import { AddressChip, Callout, DotList, ExternalLink, Part, PROSE, Section, SourceLink } from './ui';
import { BotLink } from './WatchButton';

type Team = { protocol: Protocol | null; items: Period['redeployed'] };

/** The redeployed programs under the protocol that runs them, by its name; those that none of the listed ones runs last. */
export function byTeam(redeployed: Period['redeployed']): Team[] {
  const teams: Team[] = [...ATLAS.protocols, null].map((protocol) => ({ protocol, items: redeployed.filter((x) => runnerOf(x.program) === protocol) }));
  return teams.filter((x) => x.items.length > 0);
}

/** The changes on programs that another protocol than the one running it relies on. */
export function farReaching(period: Period): Pick<Period, 'redeployed' | 'authorities' | 'multisigs'> {
  const reaches = (id: string) => protocolsOn(id).some((p) => p !== runnerOf(id));
  return {
    redeployed: period.redeployed.filter((x) => reaches(x.program)),
    authorities: period.authorities.filter((x) => reaches(x.program)),
    multisigs: period.multisigs.filter((x) => reaches(programOf(x))),
  };
}

const None = ({ children }: { children: ReactNode }) => <p className="q-panel mt-6 text-sm leading-6 text-fg-muted">{children}</p>;

const PQ_LISTS = [
  ['added', 'weeklyPqAdded'],
  ['removed', 'weeklyPqRemoved'],
  ['entered', 'weeklyPqEntered'],
  ['left', 'weeklyPqLeft'],
  ['not_shown', 'weeklyPqNotShown'],
] as const;

/** Post-quantum members in one issue: how many multisigs have one, which got or lost one, and what the read cannot show.
 *  While no program is reviewed, it says so where the counts are. */
export function PqPart({ pq }: { pq: IssuePq }) {
  const rows = PQ_LISTS.flatMap(([list, label]) => pq[list].map((multisig) => ({ list, label, multisig })));
  const group = (multisig: string) => GROUPS.get(multisig);
  return (
    <Part id="weekly-pq" title={t('weeklyPqTitle')} sub={t('weeklyPqSub')}>
      <ul className="q-metrics mt-6">
        <li>
          <strong>{pq.with_a_post_quantum_member}</strong>
          <span>{t('weeklyPqWith', { n: pq.total })}</span>
        </li>
        <li>
          <strong>{pq.not_determined ?? 0}</strong>
          <span>{t('weeklyPqNotDetermined')}</span>
        </li>
      </ul>
      {pq.reviewed_programs.length === 0 ? (
        <Callout tone="info" className="mt-6 max-w-3xl">
          {t('weeklyPqReviewedNone')}
        </Callout>
      ) : (
        <p className="q-note mt-4">{t('weeklyPqReviewed', { n: pq.reviewed_programs.length })}</p>
      )}
      {rows.length > 0 ? (
        <div className="q-panel mt-6">
          <ul>
            {rows.map(({ list, label, multisig }) => {
              const g = group(multisig);
              return (
                <li key={`${list}-${multisig}`} className="q-record q-change">
                  <div>
                    {g && <ProgramLink id={programBehind(g).id} />}
                    <small>
                      <AddressChip value={multisig} href={solscan(multisig)} />
                    </small>
                  </div>
                  <span className="q-token">{t(label)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <None>{t(pq.with_a_post_quantum_member === 0 ? 'weeklyPqNoneYet' : 'weeklyPqNoChange')}</None>
      )}
      <p className="q-note mt-4">
        {pq.before_read_at === null ? t('weeklyPqReadOnce', { now: longDate(pq.read_at) }) : t('weeklyPqReads', { now: longDate(pq.read_at), before: longDate(pq.before_read_at) })}
        {!pq.comparable && pq.before_read_at !== null && ` ${t('weeklyPqMethod')}`}
      </p>
      {REPO_URL && (
        <p className="mt-5 text-sm">
          <ExternalLink href={`${REPO_URL}/blob/main/docs/pq-migration.md`}>{t('weeklyPqHow')}</ExternalLink>
        </p>
      )}
    </Part>
  );
}

/** One issue of Qanary Weekly: what changed between two reads of the listed programs, and the dated news on the move to
 *  post-quantum signatures. /weekly shows the newest issue; each issue keeps its own address. */
export function Weekly({ slug }: { slug?: string }) {
  const shown = useSlug('weekly');
  const issue = ISSUES.find((i) => i.slug === (slug ?? shown)) ?? ISSUES[0];
  const { period, news } = issue;
  const [from, to] = [longDate(period.from), longDate(period.to)];
  const far = farReaching(period);
  const signers = period.multisigs.filter((m) => m.signers_changed);
  const added = period.programs - period.programs_compared;
  const metrics = [
    [period.redeployed.length, t('weeklyRedeployed', { n: period.programs_compared })],
    [period.authorities.length, t('weeklyAuthorities')],
    [signers.length, t('weeklySigners', { n: period.multisigs_compared })],
    [far.redeployed.length + far.authorities.length + far.multisigs.length, t('weeklyFar')],
  ] as const;
  return (
    <Section
      id="weekly"
      eyebrow={t('weeklyEyebrow', { n: issue.number, date: longDate(issue.slug) })}
      title={t('weeklyTitle')}
      sub={t('weeklySub', { protocols: period.protocols, from, to })}
      aside={
        <div className="q-actions">
          {WATCH_BOT && <BotLink href={botUrl(WATCH_BOT)} label={t('weeklyFollow')} primary />}
          <CopyLink url={`${SITE_URL}${issuePath(issue.slug)}`} />
        </div>
      }
    >
      <ul className="q-metrics">
        {metrics.map(([value, label]) => (
          <li key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <Callout tone="info" className="mt-8 max-w-3xl">
        {t('weeklyNotice')}
      </Callout>

      <Part id="weekly-shared" title={t('weeklySharedTitle')} sub={t('weeklySharedSub')} className="mt-14">
        {far.redeployed.length + far.authorities.length + far.multisigs.length > 0 ? (
          <div className="q-panel mt-6">
            <ChangeRows {...far} others />
          </div>
        ) : (
          <None>{t('histNothing')}</None>
        )}
      </Part>

      <Part id="weekly-control" title={t('weeklyControlTitle')} sub={t('weeklyControlSub')}>
        {period.authorities.length + period.multisigs.length > 0 ? (
          <div className="q-panel mt-6">
            <ChangeRows authorities={period.authorities} multisigs={period.multisigs} />
          </div>
        ) : (
          <None>{t('histNothing')}</None>
        )}
        {period.signers_not_determined > 0 && <p className="q-note mt-4">{t('atlasChangesUnknown', { n: period.signers_not_determined })}</p>}
      </Part>

      <Part id="weekly-programs" title={t('weeklyProgramsTitle')} sub={t('weeklyProgramsSub')}>
        {period.redeployed.length > 0 ? (
          <div className="q-panel mt-6">
            <ul>
              {byTeam(period.redeployed).map(({ protocol, items }) => (
                <li key={protocol?.slug ?? 'none'} className="q-week">
                  <h3>
                    {protocol ? (
                      <Link to={protocolPath(protocol.slug)} className="hover:text-canary">
                        {protocol.name}
                      </Link>
                    ) : (
                      t('weeklyNoTeam')
                    )}
                  </h3>
                  <ul>
                    {items.map((x) => (
                      <li key={x.program}>
                        <ProgramLink id={x.program} />
                        {x.date && <span>{longDate(x.date)}</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <None>{t('histNothing')}</None>
        )}
        {added > 0 && <p className="q-note mt-4">{t('weeklyNew', { n: added })}</p>}
      </Part>

      {issue.pq && <PqPart pq={issue.pq} />}

      <Part id="weekly-quantum" title={t('weeklyQuantumTitle')} sub={t('weeklyQuantumSub')}>
        {news.length > 0 ? (
          <div className="q-panel mt-6">
            <ul>
              {news.map((x) => (
                <li key={x.url + x.date} className="q-week">
                  <h3>{longDate(x.date)}</h3>
                  <p className="text-sm leading-6 text-fg-muted">
                    {x.text} <SourceLink url={x.url} />
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <None>{t('weeklyQuantumNone')}</None>
        )}
        <p className="mt-5">
          <Link to={PATHS.qday} className="q-link">
            {t('weeklyQuantumLink')} <ArrowRight />
          </Link>
        </p>
      </Part>

      <Part id="weekly-how" title={t('weeklyHowTitle')}>
        <DotList
          className={`mt-4 ${PROSE}`}
          items={[
            t('weeklyHowRead', { from, to, fromSlot: period.from_slot.toLocaleString('en-US'), toSlot: period.to_slot.toLocaleString('en-US') }),
            t('weeklyHowOnce'),
            t('atlasLimitRedeployed'),
            t('weeklyHowCoverage', { protocols: period.protocols, programs: period.programs }),
          ]}
        />
        <p className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {REPO_URL && <ExternalLink href={`${REPO_URL}/blob/main/docs/weekly.md`}>{t('weeklyMethod')}</ExternalLink>}
          {REPO_URL && <ExternalLink href={`${REPO_URL}/issues`}>{t('protocolWrong')}</ExternalLink>}
        </p>
      </Part>

      <Part id="weekly-issues" title={t('weeklyAllTitle')}>
        <ul className="q-panel mt-6">
          {ISSUES.map((i) => (
            <li key={i.slug} className="q-record">
              <div>
                <Link to={issuePath(i.slug)} aria-current={i === issue ? 'page' : undefined} className="q-record-name">
                  {t('weeklyIssue', { n: i.number })}
                </Link>
                <small>{t('protocolPeriod', { from: longDate(i.period.from), to: longDate(i.period.to) })}</small>
              </div>
              <span className="q-token">{longDate(i.slug)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm">
          <ExternalLink href={FEED_PATH}>{t('weeklyFeed')}</ExternalLink>
        </p>
      </Part>
    </Section>
  );
}
