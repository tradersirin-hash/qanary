import { useState } from 'react';
import { t } from '../copy';
import { ATLAS, PROGRAMS, protocolsOn, type Protocol } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import { HISTORY, historyOf } from '../data/history';
import { longDate, short } from '../lib/format';
import { followUrl, REPO_URL, SITE_URL, solscan, WATCH_BOT } from '../lib/links';
import { Link, navigate, PATHS, protocolPath, useSlug } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { Block, FollowBlock } from './Atlas';
import { controlBlocks, runnerOf } from './atlasFacts';
import { firstProgram } from './atlasMap';
import { ChangeRows, ProgramLink, ProtocolLinks } from './ChangeRecords';
import { CopyLink } from './CopyLink';
import { Info } from './icons';
import { ProtocolMap } from './ProtocolMap';
import { AddressChip, ExternalLink, INLINE_LINK, NOTE, Part, PROSE, rich, Section } from './ui';
import { BotLink } from './WatchButton';

/** The page of one protocol of the Atlas: its programs, who can upgrade them, who else relies on them and every change
 *  between the reads. The same facts as its entry in the Atlas, under an address of its own that a team can share. */
export function ProtocolPage({ slug }: { slug?: string }) {
  const shown = useSlug('protocol');
  const protocol = ATLAS.protocols.find((p) => p.slug === (slug ?? shown));
  // Nothing to keep between two protocols: the chosen program of the map belongs to one of them.
  return protocol ? <Page key={protocol.slug} protocol={protocol} /> : null;
}

/** The protocol's programs that another listed protocol runs or uses too. */
const sharedOf = (protocol: Protocol) =>
  protocol.programs.map(({ id }) => ({ id, others: protocolsOn(id).filter((p) => p !== protocol) })).filter((x) => x.others.length > 0);

function Page({ protocol }: { protocol: Protocol }) {
  const [program, setProgram] = useState(() => firstProgram(protocol));
  const { name, slug, programs, note } = protocol;
  const blocks = controlBlocks(protocol);
  const periods = historyOf(protocol);
  const shared = sharedOf(protocol);
  const changes = periods.reduce((n, p) => n + p.redeployed.length + p.authorities.length + p.multisigs.length, 0);
  const byOthers = programs.filter((p) => p.relation === 'uses').length;
  const since = longDate(HISTORY.at(-1)!.from);
  const read = longDate(ATLAS.read_at);
  // A protocol that came onto the list with this read has nothing to compare yet.
  const isNew = programs.every((p) => PROGRAMS.get(p.id)!.changes === null) && changes === 0;
  const metrics = [
    [programs.length, t('censusStatPrograms')],
    [byOthers, t('protocolByOthers')],
    [blocks.length, t('protocolControllers')],
    [isNew ? '–' : changes, isNew ? t('protocolChangesNew') : t('protocolChanges', { since })],
  ] as const;
  return (
    <Section
      id="protocol"
      eyebrow={t('protocolEyebrow')}
      title={name}
      sub={t('protocolSub', { protocol: name, read })}
      aside={
        <div className="q-actions">
          {WATCH_BOT && FOLLOW.protocols[slug] && <BotLink href={followUrl(WATCH_BOT, slug)} label={t('atlasFollow')} name={name} primary />}
          <CopyLink url={`${SITE_URL}${protocolPath(slug)}`} />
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

      {note && (
        <div className="q-panel mt-10">
          <p className="flex max-w-3xl gap-2 text-sm leading-6 text-fg-muted">
            <Info className="mt-1 h-4 w-4 shrink-0 text-info" />
            <span className="min-w-0">{note.text}</span>
          </p>
          {note.program && (
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-6 text-sm">
              <AddressChip value={note.program} href={solscan(note.program)} />
              <Link to={`${PATHS.home}${addressHash(note.program)}`} className={INLINE_LINK}>
                {t('atlasOpenScan')}
                <span className="sr-only">: {short(note.program)}</span>
              </Link>
            </p>
          )}
        </div>
      )}

      <Part id="protocol-upgrades" title={t('protocolUpgradesTitle')} sub={t('protocolUpgradesSub')} className="mt-14">
        <div className="mt-6 space-y-5">
          {blocks.map((block) => (
            <div key={block.programs[0].program.id} className="rounded-card border border-line bg-panel [&>*]:border-t-0">
              <Block block={block} entry={slug} level="h3" />
            </div>
          ))}
        </div>
      </Part>

      <Part id="protocol-map" title={t('protocolMapTitle')} sub={t('protocolMapSub', { protocol: name })}>
        <div className="mt-6">
          <ProtocolMap
            place={{ protocol, program }}
            go={(next) => (next.protocol === protocol ? setProgram(next.program) : navigate(protocolPath(next.protocol.slug)))}
            ids="protocol-map"
            follow={false}
          />
        </div>
        {shared.length > 0 && (
          <div className="q-panel mt-5">
            <h3 className="q-h2">{t('protocolSharedTitle')}</h3>
            <ul className="mt-2">
              {shared.map(({ id, others }) => {
                const runner = runnerOf(id);
                const rest = others.filter((p) => p !== runner);
                return (
                  <li key={id} className="q-record">
                    <div>
                      <ProgramLink id={id} />
                      <small>
                        {runner === protocol ? t('protocolRunsIt', { protocol: name }) : runner ? rich('protocolRunBy', { protocol: <ProtocolLinks protocols={[runner]} /> }) : t('protocolRunByNone')}
                        {rest.length > 0 && <> {rich('recordAlso', { protocols: <ProtocolLinks protocols={rest} /> })}</>}
                      </small>
                    </div>
                    <span className="q-token">{t('mapLinked', { n: others.length + 1 })}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Part>

      <Part id="protocol-history" title={t('protocolHistoryTitle')} sub={t('protocolHistorySub')}>
        <div className="mt-6 space-y-5">
          {isNew && <p className="q-panel text-sm leading-6 text-fg-muted">{t('protocolHistoryNew', { read })}</p>}
          {!isNew &&
            periods.map((p) => (
              <div key={p.to} className="q-panel">
                <h3 className="q-h2">{t('protocolPeriod', { from: longDate(p.from), to: longDate(p.to) })}</h3>
                {p.redeployed.length + p.authorities.length + p.multisigs.length > 0 ? <ChangeRows {...p} /> : <p className="q-note mt-3">{t('histNothing')}</p>}
              </div>
            ))}
        </div>
      </Part>

      <Part id="protocol-follow" title={t('protocolFollowTitle')}>
        <div className="mt-6 rounded-card border border-line bg-panel [&>*]:border-t-0">
          <FollowBlock protocol={protocol} />
        </div>
      </Part>

      <div className="mt-14 border-t border-line pt-6">
        <p className={PROSE}>{t('protocolIndependent', { protocol: name })}</p>
        <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link to={`${PATHS.atlas}#${slug}`} className={INLINE_LINK}>
            {t('protocolInAtlas')}
          </Link>
          <Link to={PATHS.weekly} className={INLINE_LINK}>
            {t('weeklyName')}
          </Link>
          {REPO_URL && <ExternalLink href={`${REPO_URL}/blob/main/docs/atlas.md`}>{t('atlasMethodLink')}</ExternalLink>}
          {REPO_URL && <ExternalLink href={`${REPO_URL}/issues`}>{t('protocolWrong')}</ExternalLink>}
        </p>
        <p className={`mt-4 max-w-3xl ${NOTE}`}>{t('histNote')} {t('atlasLimitRedeployed')}</p>
      </div>
    </Section>
  );
}
