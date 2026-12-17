import { useSyncExternalStore } from 'react';

// The programs a visitor follows on the Watch page. The list is kept in this browser's storage and is sent nowhere: no
// account, no request. When the browser blocks storage it lasts until the page is closed.

/** As many as Qanary Watch follows for one chat (MAX_WATCHES_PER_CHAT in watch/src/config.mjs). */
export const MAX_WATCHED = 100;
const STORE = 'qanary.watch.v1';
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** The list in a stored text: its addresses, each once, no more than the limit. Anything else in it is left out. */
export function parseList(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((x): x is string => typeof x === 'string' && ADDRESS.test(x)))].slice(0, MAX_WATCHED);
  } catch {
    return [];
  }
}

/** The list after `ids` are added or removed; null when they do not all fit, so that a group is never added in part. */
export function nextList(list: readonly string[], ids: readonly string[], on: boolean): string[] | null {
  if (!on) return list.filter((id) => !ids.includes(id));
  const next = [...new Set([...list, ...ids])];
  return next.length > MAX_WATCHED ? null : next;
}

const NONE: readonly string[] = [];
const listeners = new Set<() => void>();
let list: readonly string[] | null = null;
/** False once the browser refused to store the list. */
let stored = true;

function current(): readonly string[] {
  if (list === null) {
    try {
      list = parseList(window.localStorage.getItem(STORE));
    } catch {
      stored = false;
      list = NONE;
    }
  }
  return list;
}

// Another tab changed the list.
function onStorage(e: StorageEvent) {
  if (e.key !== STORE && e.key !== null) return;
  list = null;
  for (const l of listeners) l();
}

function subscribe(onChange: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

export const useWatchlist = (): readonly string[] => useSyncExternalStore(subscribe, current, () => NONE);

/** Adds or removes programs. 'full': they do not all fit and nothing changed. 'session': the browser did not store it. */
export function setWatched(ids: readonly string[], on: boolean): 'ok' | 'session' | 'full' {
  const next = nextList(current(), ids, on);
  if (!next) return 'full';
  list = next;
  try {
    window.localStorage.setItem(STORE, JSON.stringify(next));
    stored = true;
  } catch {
    stored = false;
  }
  for (const l of listeners) l();
  return stored ? 'ok' : 'session';
}
