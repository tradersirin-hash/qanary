import { t } from '../copy';
import { MAX_WATCHED, setWatched, useWatchlist } from '../lib/watchlist';
import { Bell, Check } from './icons';
import { toast } from './Toast';
import { cn } from './ui';

function change(ids: readonly string[], on: boolean) {
  const done = setWatched(ids, on);
  if (done === 'full') return toast(t('listFull', { max: MAX_WATCHED }));
  toast(t(on ? (done === 'session' ? 'listAddedSession' : 'listAdded') : 'listRemoved'));
}

/** Puts a program on the visitor's watchlist or takes it off. `name` tells two such buttons apart for a screen reader. */
export function WatchButton({ id, name, small = false }: { id: string; name?: string; small?: boolean }) {
  const on = useWatchlist().includes(id);
  return (
    <button type="button" aria-pressed={on} onClick={() => change([id], !on)} className={cn('q-action', small && 'q-action-small')}>
      {on ? <Check /> : <Bell />}
      {t(on ? 'listWatching' : 'listWatch')}
      {name && <span className="sr-only">: {name}</span>}
    </button>
  );
}

/** The same for all programs of a protocol at once. */
export function WatchAllButton({ ids }: { ids: readonly string[] }) {
  const list = useWatchlist();
  const on = ids.every((id) => list.includes(id));
  return (
    <button type="button" aria-pressed={on} onClick={() => change(ids, !on)} className="q-action">
      {on ? <Check /> : <Bell />}
      {t(on ? 'listUnwatchAll' : 'listWatchAll', { n: ids.length })}
    </button>
  );
}
