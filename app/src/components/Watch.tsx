import { useEffect, useRef } from 'react';
import { t } from '../copy';
import { ATLAS, PROGRAMS } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import EXAMPLE from '../data/watch-example.json';
import { longDate, short } from '../lib/format';
import { botUrl, WATCH_BOT } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { MAX_WATCHED, useWatchlist } from '../lib/watchlist';
import { LiveCheck } from './Atlas';
import { sharedPrograms } from './atlasFacts';
import { programName } from './atlasMap';
import { ArrowRight, Bookmark, ChevronDown, Copy } from './icons';
import { RecordName } from './ProgramHistory';
import { toast } from './Toast';
import { ExternalLink, Section } from './ui';
import { BotLink, FollowLink, WatchButton } from './WatchButton';

/** What an empty list offers: the programs most protocols rely on. */
const SUGGESTED = sharedPrograms()
  .slice(0, 3)
  .map((s) => s.program);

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
      <div className="q-record q-watched border-b-0">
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
        <div className="q-actions">
          <FollowLink small id={id} name={nameOf(id)} />
          <WatchButton small id={id} name={nameOf(id)} />
        </div>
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

const STEPS = [
  ['botStep1', 'botStep1Body'],
  ['botStep2', 'botStep2Body'],
  ['botStep3', 'botStep3Body'],
] as const;

type Line = readonly { readonly text: string; readonly as?: string }[];

/** A message of the bot, from the lines its own templates gave (watch/scripts/build-example.mjs). Its links stay plain text. */
function Sample({ title, lines }: { title: string; lines: readonly Line[] }) {
  return (
    <figure className="q-sample">
      <figcaption>{title}</figcaption>
      <blockquote>
        {lines.map((line, i) => (
          <p key={i}>{line.map(({ text, as }, j) => (as === 'b' ? <b key={j}>{text}</b> : as === 'code' ? <code key={j}>{text}</code> : text))}</p>
        ))}
      </blockquote>
    </figure>
  );
}

/** The Telegram bot, with a list of the programs a visitor saved. That list never leaves the browser, and alerts come from the bot
 *  alone. */
export function Watch() {
  const list = useWatchlist();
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
      sub={t('listSub')}
      aside={
        <div className="q-actions">
          <BotLink primary href={botUrl(WATCH_BOT!, 'request')} label={t('botRequest')} />
        </div>
      }
    >
      <section aria-labelledby="watch-steps" className="q-panel">
        <div className="q-panelhead">
          <h2 id="watch-steps" className="q-h2">
            {t('botStepsTitle')}
          </h2>
          <span className="q-token">{t('botStatus')}</span>
        </div>
        <ol className="q-watchsteps">
          {STEPS.map(([name, body], i) => (
            <li key={name}>
              <span aria-hidden>{i + 1}</span>
              <h3>{t(name)}</h3>
              <p>{t(body, { limit: FOLLOW.addresses_per_chat })}</p>
            </li>
          ))}
        </ol>
        <div className="q-samples">
          <Sample title={t('botSampleAlert')} lines={EXAMPLE.alert} />
          <Sample title={t('botSampleWeekly')} lines={EXAMPLE.weekly} />
        </div>
        <p className="q-note mt-4">{t('botSampleNote')}</p>
      </section>

      <section aria-labelledby="watch-saved" className="q-panel mt-[18px]">
        <div className="q-panelhead">
          <h2 ref={title} id="watch-saved" tabIndex={-1} className="q-h2 focus:outline-hidden">
            {t('listSaved')}
          </h2>
          <span className="q-token">{t('listCount', { n: list.length, max: MAX_WATCHED })}</span>
        </div>
        <div aria-hidden className="q-bar">
          <i style={{ width: `${(100 * list.length) / MAX_WATCHED}%` }} />
        </div>
        <p className="q-note mt-4">{t('listNote', { before: longDate(ATLAS.before_read_at), after: longDate(ATLAS.read_at) })}</p>
        {list.length === 0 && (
          <div className="q-empty">
            <Bookmark />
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
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link to={PATHS.atlas} className="q-action q-action-small">
            {t('listAdd')} <ArrowRight />
          </Link>
        </div>
        {list.length > 0 && (
          <details className="q-fold">
            <summary>
              {t('botGroup')} <ChevronDown />
            </summary>
            <p className="q-note">{t('botHow')}</p>
            <ul>
              {list.map((id) => (
                <Command key={id} id={id} />
              ))}
            </ul>
          </details>
        )}
        <p className="q-note mt-5">
          {t('botListNote')} <ExternalLink href={botUrl(WATCH_BOT!, 'list')}>{t('botList')}</ExternalLink>
        </p>
      </section>
    </Section>
  );
}
