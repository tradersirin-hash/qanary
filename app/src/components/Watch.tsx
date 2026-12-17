import { useEffect, useRef, useState } from 'react';
import { t } from '../copy';
import { ATLAS, PROGRAMS } from '../data/atlas';
import { longDate, short } from '../lib/format';
import { botUrl, WATCH_BOT } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { MAX_WATCHED, useWatchlist } from '../lib/watchlist';
import { LiveCheck } from './Atlas';
import { sharedPrograms } from './atlasFacts';
import { programName } from './atlasMap';
import { ArrowRight, Bell, Copy } from './icons';
import { RecordName } from './ProgramHistory';
import { toast } from './Toast';
import { ExternalLink, Section } from './ui';
import { WatchButton } from './WatchButton';

/** What an empty list offers: the programs most protocols rely on. */
const SUGGESTED = sharedPrograms()
  .slice(0, 3)
  .map((s) => s.program);

/** How many bot commands show at first. */
const FIRST = 3;

function nameOf(id: string): string {
  const program = PROGRAMS.get(id);
  return program ? programName(program) : short(id);
}

/** One program of the list. One that the Atlas has shows its recorded changes and can be read again here. */
function Watched({ id }: { id: string }) {
  const program = PROGRAMS.get(id);
  const name = `watch-${id}`;
  return (
    <li className="border-b border-line last:border-b-0">
      <div className="q-record border-b-0">
        {program ? (
          <RecordName program={program} id={name} />
        ) : (
          <div>
            <Link to={`${PATHS.home}${addressHash(id)}`} className="q-record-name font-mono">
              <span className="sr-only">{t('atlasOpenScan')}: </span>
              {short(id)} <span aria-hidden>↗</span>
            </Link>
            <small>{t('listUnlisted')}</small>
          </div>
        )}
        <WatchButton small id={id} name={nameOf(id)} />
      </div>
      {program && (
        <div className="-mt-5 pb-4">
          <LiveCheck program={program} title={name} />
        </div>
      )}
    </li>
  );
}

function Command({ id }: { id: string }) {
  const command = `/watch ${id}`;
  // Without the Clipboard API the command can still be selected by hand.
  const copy = () =>
    void navigator.clipboard?.writeText(command).then(
      () => toast(t('botCopied')),
      () => {},
    );
  return (
    <li className="q-record">
      <div>
        <span className="q-record-name">{nameOf(id)}</span>
        <code className="mt-1.5 block break-all font-mono text-xs leading-5 text-fg-muted">{command}</code>
      </div>
      <button type="button" onClick={copy} aria-label={`${t('botCopy')}: ${nameOf(id)}`} className="q-action q-action-small">
        <Copy />
      </button>
    </li>
  );
}

/** The programs a visitor follows. The list never leaves the browser; alerts come only from the Telegram bot. */
export function Watch() {
  const list = useWatchlist();
  const [all, setAll] = useState(false);
  const commands = all ? list : list.slice(0, FIRST);
  const title = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);

  // The row of a pressed button can leave the list: the focus then goes to the list's title instead of <body>.
  useEffect(() => {
    if (pressed.current && document.activeElement === document.body) title.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [list]);

  return (
    <Section
      id="watch"
      eyebrow={t('listEyebrow')}
      title={t('listTitle')}
      sub={t('listSub', { before: longDate(ATLAS.before_read_at), after: longDate(ATLAS.read_at) })}
      aside={
        <div className="q-actions">
          <Link to={PATHS.atlas} className="q-action q-action-primary">
            {t('listAdd')} <ArrowRight />
          </Link>
        </div>
      }
    >
      <div className="q-panel">
        <div className="q-panelhead">
          <h2 ref={title} tabIndex={-1} className="q-h2 focus:outline-hidden">
            {t('listSaved')}
          </h2>
          <span className="q-token">{t('listCount', { n: list.length, max: MAX_WATCHED })}</span>
        </div>
        <div aria-hidden className="q-bar">
          <i style={{ width: `${(100 * list.length) / MAX_WATCHED}%` }} />
        </div>
        <p className="q-note mt-4">{t('listNote')}</p>
        {list.length === 0 && (
          <div className="q-empty">
            <Bell />
            <h3 className="q-h2">{t('listEmptyTitle')}</h3>
            <p className="max-w-md text-sm leading-6 text-fg-muted">{t('listEmptyBody')}</p>
          </div>
        )}
        <ul onClick={() => (pressed.current = true)}>
          {list.length > 0
            ? list.map((id) => <Watched key={id} id={id} />)
            : SUGGESTED.map((p) => (
                <li key={p.id} className="q-record">
                  <RecordName program={p} />
                  <WatchButton small id={p.id} name={programName(p)} />
                </li>
              ))}
        </ul>
      </div>

      <section aria-labelledby="watch-bot" className="q-panel mt-[18px]">
        <div className="q-panelhead">
          <h2 id="watch-bot" className="q-h2">
            {t('botTitle')}
          </h2>
          <span className="q-token">{t('botStatus')}</span>
        </div>
        <p className="max-w-3xl text-sm leading-6 text-fg-muted">{t('botBody')}</p>
        <p className="mt-4 text-sm leading-6 text-fg-muted">{t(list.length > 0 ? 'botHow' : 'botNone')}</p>
        <ul>
          {commands.map((id) => (
            <Command key={id} id={id} />
          ))}
        </ul>
        {commands.length < list.length && (
          <button type="button" onClick={() => setAll(true)} className="q-action q-action-small mt-3">
            {t('histMore', { n: list.length })}
          </button>
        )}
        <p className="mt-5 text-sm">
          <ExternalLink href={botUrl(WATCH_BOT!)}>{t('botOpen')}</ExternalLink>
        </p>
      </section>
    </Section>
  );
}
