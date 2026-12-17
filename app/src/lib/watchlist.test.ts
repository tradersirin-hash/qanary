import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATLAS } from '../data/atlas';
import watchConfig from '../../../watch/src/config.mjs?raw';
import { MAX_WATCHED, nextList, parseList } from './watchlist';

const IDS = ATLAS.programs.map((p) => p.id);

describe('the stored list', () => {
  it('keeps addresses only, each once, and no more than the limit', () => {
    expect(parseList(JSON.stringify([IDS[0], IDS[0], 'not an address', 5, null, IDS[1]]))).toEqual([IDS[0], IDS[1]]);
    expect(parseList(JSON.stringify(IDS))).toEqual(IDS.slice(0, MAX_WATCHED));
  });

  it('is empty for anything that is not a list', () => {
    for (const raw of [null, '', '{', '{}', '"x"', 'null']) expect(parseList(raw), String(raw)).toEqual([]);
  });
});

describe('adding and removing', () => {
  it('adds each program once and keeps the order', () => {
    expect(nextList([IDS[0]], [IDS[1], IDS[0]], true)).toEqual([IDS[0], IDS[1]]);
    expect(nextList([IDS[0], IDS[1]], [IDS[0]], false)).toEqual([IDS[1]]);
  });

  it('adds all programs of a group or none of them', () => {
    const list = IDS.slice(0, MAX_WATCHED - 1);
    expect(nextList(list, IDS.slice(30, 32), true)).toBeNull();
    expect(nextList(list, [IDS[30]], true)).toHaveLength(MAX_WATCHED);
    expect(nextList(IDS.slice(0, MAX_WATCHED), [IDS[0]], true)).toHaveLength(MAX_WATCHED);
  });

  it('holds as many programs as the bot follows for one chat', () => {
    expect(Number(watchConfig.match(/'MAX_WATCHES_PER_CHAT', (\d+)/)![1])).toBe(MAX_WATCHED);
  });
});

describe('in a browser', () => {
  let saved: Record<string, string>;
  let blocked: boolean;
  beforeEach(() => {
    saved = {};
    blocked = false;
    const storage = {
      getItem: (k: string) => saved[k] ?? null,
      setItem: (k: string, v: string) => {
        if (blocked) throw new Error('QuotaExceededError');
        saved[k] = v;
      },
    };
    vi.stubGlobal('window', { localStorage: storage, addEventListener() {}, removeEventListener() {} });
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stores the list, and says when the browser refuses to', async () => {
    const { setWatched } = await import('./watchlist');
    expect(setWatched([IDS[0]], true)).toBe('ok');
    expect(Object.values(saved)).toEqual([JSON.stringify([IDS[0]])]);
    expect(setWatched(IDS.slice(1, 40), true)).toBe('full');
    expect(Object.values(saved)).toEqual([JSON.stringify([IDS[0]])]);
    blocked = true;
    expect(setWatched([IDS[1]], true)).toBe('session');
    blocked = false;
    // What was only kept for this visit is stored with the next change.
    expect(setWatched([IDS[2]], true)).toBe('ok');
    expect(Object.values(saved)).toEqual([JSON.stringify(IDS.slice(0, 3))]);
  });
});
