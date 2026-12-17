import { t } from '../copy';
import { WATCH_BOT, watchUrl } from '../lib/links';
import { MAX_WATCHED, setWatched, useWatchlist } from '../lib/watchlist';
import { ArrowUpRight, Bookmark, Check } from './icons';
import { toast } from './Toast';
import { cn } from './ui';

function change(ids: readonly string[], on: boolean) {
  const done = setWatched(ids, on);
  if (done === 'full') return toast(t('listFull', { max: MAX_WATCHED }));
  toast(t(on ? (done === 'session' ? 'listAddedSession' : 'listAdded') : 'listRemoved'));
}

/** Saves a program in this browser, for the Watch page, or takes it off that list. `name` tells two such buttons apart for a screen reader. */
export function WatchButton({ id, name, small = false }: { id: string; name?: string; small?: boolean }) {
  const on = useWatchlist().includes(id);
  return (
    <button type="button" aria-pressed={on} onClick={() => change([id], !on)} className={cn('q-action', small && 'q-action-small')}>
      {on ? <Check /> : <Bookmark />}
      {t(on ? 'listWatching' : 'listWatch')}
      {name && <span className="sr-only">: {name}</span>}
    </button>
  );
}

/** A link that opens the Watch bot in Telegram. `name` says what it is about, for a screen reader. */
export function BotLink({ href, label, name, small = false, primary = false }: { href: string; label: string; name?: string; small?: boolean; primary?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn('q-action', small && 'q-action-small', primary && 'q-action-primary')}>
      {label}
      <span className="sr-only">
        {name && `: ${name}`} {t('opensNewTab')}
      </span>
      <ArrowUpRight />
    </a>
  );
}

/** Opens the bot to follow one address. Nothing while the site names no bot. */
export function FollowLink({ id, name, small, bot = WATCH_BOT }: { id: string; name?: string; small?: boolean; bot?: string | null }) {
  return bot && <BotLink href={watchUrl(bot, id)} label={t('atlasFollow')} name={name} small={small} />;
}

/** The same for all programs of a protocol at once. */
export function WatchAllButton({ ids }: { ids: readonly string[] }) {
  const list = useWatchlist();
  const on = ids.every((id) => list.includes(id));
  return (
    <button type="button" aria-pressed={on} onClick={() => change(ids, !on)} className="q-action">
      {on ? <Check /> : <Bookmark />}
      {t(on ? 'listUnwatchAll' : 'listWatchAll', { n: ids.length })}
    </button>
  );
}
