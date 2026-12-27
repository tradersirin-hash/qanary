import { useEffect, useRef, useState } from 'react';
import { t } from '../copy';
import { FOLLOW, KEY_TRACKER_SLUG } from '../data/follow';
import { TRACKER, type TrackedProgram } from '../data/keys';
import { longDate, utcMinute } from '../lib/format';
import { followUrl, REPO_URL, WATCH_BOT } from '../lib/links';
import { Link, PATHS, protocolPath } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { liveCount, matchTeams, stateText, whoText, type LiveCount, type Part as ListPart } from './keysFacts';
import { Button, Callout, cn, DotList, ExternalLink, FIELD, FIELD_LABEL, INLINE_LINK, Part, PROSE, rich, Section, Spinner, Stat, StatGrid } from './ui';
import { BotLink } from './WatchButton';

const { programs: P, multisigs: M, keys: K } = TRACKER.totals;
const SLOT = TRACKER.slot.toLocaleString('en-US');
const DATE = longDate(TRACKER.read_at);
const ATLAS_PROGRAMS = TRACKER.programs.filter((p) => p.atlas).length;

/** How long the read made in the browser may take. */
const LIVE_MS = 20_000;

/** The count, read again from the chain when the page opens. Until then, and when the read fails, it is that of the table. */
function Counter() {
  const [live, setLive] = useState<'reading' | 'failed' | LiveCount>('reading');
  const running = useRef<AbortController | null>(null);

  const read = async () => {
    if (running.current) return;
    const abort = new AbortController();
    running.current = abort;
    setLive('reading');
    const timer = setTimeout(() => abort.abort(), LIVE_MS);
    let next: LiveCount | null = null;
    try {
      // The chain SDK loads with the first read, and heeds no signal while it does.
      const { readControllers } = await import('../lib/keysLive');
      next = await liveCount(await readControllers(TRACKER.multisigs.map((m) => m.address), abort.signal), Date.now());
    } catch {
      // The table's count stays, and the line under it says so.
    }
    clearTimeout(timer);
    if (running.current !== abort) return;
    running.current = null;
    setLive(next ?? 'failed');
  };

  useEffect(() => {
    void read();
    return () => {
      const abort = running.current;
      running.current = null;
      abort?.abort();
    };
  }, []);

  const reading = live === 'reading';
  const now = typeof live === 'object' ? live : null;
  return (
    <div className="q-panel q-tally">
      <p className="q-tally-figure">
        {t('keysCount', { n: now?.pq ?? M.with_a_post_quantum_member, total: now?.total ?? M.total })}
      </p>
      <div className="min-w-0">
        <p className="q-tally-line">{t('keysCountLine')}</p>
        {(now?.pq ?? M.with_a_post_quantum_member) === 0 && <p className="mt-3 text-[15px] leading-6">{t('keysZero')}</p>}
        <p role="status" className="mt-3 text-[13px] leading-6 text-fg-muted">
          {reading && t('keysReading', { date: DATE })}
          {live === 'failed' && t('keysReadFailed', { date: DATE, slot: SLOT })}
          {now && (
            <>
              {t('keysReadNow', { time: utcMinute(now.at) ?? '', slot: now.slot.toLocaleString('en-US') })}
              {now.undetermined > 0 && ` ${t('keysUndetermined', { n: now.undetermined })}`}
              {now.changed > 0 && ` ${t('keysChanged', { n: now.changed, date: DATE })}`}
            </>
          )}
        </p>
        {/* A disabled button would lose the keyboard focus, so it stays enabled and a second press does nothing. */}
        <Button size="sm" className={cn('mt-3', reading && 'cursor-progress opacity-60')} icon={reading && <Spinner />} aria-disabled={reading || undefined} onClick={() => void read()}>
          {t(reading ? 'atlasChecking' : 'keysReadAgain')}
        </Button>
      </div>
    </div>
  );
}

function ProgramLine({ program }: { program: TrackedProgram }) {
  return (
    <li>
      <Link to={`${PATHS.home}${addressHash(program.id)}`} className="q-record-name" aria-label={t('atlasOpenScanLabel', { program: `${program.team}: ${program.label}` })}>
        {program.label}
      </Link>
      <span className="q-keyline">
        <span>{whoText(program)}</span>
        <b data-state={program.state}>{stateText(program)}</b>
      </span>
    </li>
  );
}

const PARTS: { value: ListPart; label: 'keysPartAll' | 'keysPartAtlas' | 'keysPartOther'; n: number }[] = [
  { value: 'all', label: 'keysPartAll', n: P.total },
  { value: 'atlas', label: 'keysPartAtlas', n: ATLAS_PROGRAMS },
  { value: 'other', label: 'keysPartOther', n: P.total - ATLAS_PROGRAMS },
];

/** The /keys page: whether the keys that can change Solana programs have moved to post-quantum signatures. */
export function Keys() {
  const [text, setText] = useState('');
  const [part, setPart] = useState<ListPart>('all');
  const teams = matchTeams(text, part);
  const shown = teams.reduce((n, team) => n + team.programs.length, 0);

  return (
    <Section id="keys" eyebrow={t('keysEyebrow')} title={t('keysTitle')} sub={t('keysSub', { programs: P.total })}>
      <Counter />

      <StatGrid className="mt-6 grid-cols-2 lg:grid-cols-4">
        <Stat label={t('keysStatePq')} value={P.post_quantum} foot={t('keysFootPq')} />
        <Stat label={t('keysStateEd')} value={P.ed25519} foot={t('keysFootEd')} />
        <Stat label={t('migUnknown')} value={P.not_determined} foot={t('keysFootUnknown')} />
        <Stat label={t('migNoKey')} value={P.no_key} foot={t('keysFootNone')} />
      </StatGrid>
      <Callout tone="info" title={t('keysExpectTitle')} className="mt-6 max-w-3xl">
        {t('keysExpect')}
      </Callout>

      {WATCH_BOT && (
        <Part id="keys-follow" title={t('keysFollowTitle')} sub={t('keysFollow', { n: FOLLOW.key_tracker.multisigs, limit: FOLLOW.addresses_per_chat })}>
          <div className="q-actions mt-5">
            <BotLink primary href={followUrl(WATCH_BOT, KEY_TRACKER_SLUG)} label={t('atlasFollow')} name={t('keysTitle')} />
          </div>
        </Part>
      )}

      <Part id="keys-programs" title={t('keysListTitle')} sub={t('keysListSub', { date: DATE, slot: SLOT })}>
        <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="w-full max-w-md">
            <label htmlFor="keys-filter" className={FIELD_LABEL}>
              {t('keysFilter')}
            </label>
            <input id="keys-filter" type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} className={cn('mt-1.5', FIELD)} />
          </div>
          <div role="group" aria-label={t('keysPart')} className="q-tabs w-fit max-w-full flex-wrap">
            {PARTS.map((p) => (
              <button key={p.value} type="button" aria-pressed={part === p.value} onClick={() => setPart(p.value)}>
                {t(p.label)} <span className="ml-1 text-[11px]">{p.n}</span>
              </button>
            ))}
          </div>
        </div>
        <p role="status" className="mt-3 text-xs leading-5 text-fg-subtle">
          {shown > 0
            ? t('keysShown', { n: shown, total: P.total })
            : rich('keysNone', {
                scan: (
                  <Link to={PATHS.home} className={INLINE_LINK}>
                    {t('navScan')}
                  </Link>
                ),
              })}
        </p>
        {shown > 0 && (
          <div className="q-panel mt-4">
            {teams.map((team) => (
              <div key={team.name} className="q-week">
                <h3>
                  {team.protocol ? (
                    <Link to={protocolPath(team.protocol)} className="hover:text-canary">
                      {team.name}
                    </Link>
                  ) : (
                    team.name
                  )}
                </h3>
                <ul>
                  {team.programs.map((p) => (
                    <ProgramLine key={p.id} program={p} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Part>

      <Part id="keys-method" title={t('keysMethodTitle')}>
        <DotList
          className={cn('mt-4', PROSE)}
          items={[
            t('keysMethodList', { atlas: ATLAS_PROGRAMS, other: P.total - ATLAS_PROGRAMS }),
            t('keysMethodCount', { keys: K.total, ed: K.ed25519_key }),
            t('keysMethodUnknown'),
            t('keysMethodHolder'),
            rich('keysMethodAtlas', {
              link: (
                <Link to={PATHS.qday} className={INLINE_LINK}>
                  {t('qdayTitle')}
                </Link>
              ),
            }),
          ]}
        />
        {REPO_URL && (
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <ExternalLink href={`${REPO_URL}/blob/main/docs/keys.md`}>{t('atlasMethodLink')}</ExternalLink>
            <ExternalLink href={`${REPO_URL}/blob/main/app/src/data/keys.json`}>{t('keysDataLink')}</ExternalLink>
            <ExternalLink href={`${REPO_URL}/blob/main/app/scripts/keys.mjs`}>{t('atlasScriptLink')}</ExternalLink>
          </p>
        )}
      </Part>
    </Section>
  );
}
