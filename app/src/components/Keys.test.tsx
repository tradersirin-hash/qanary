import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import keysDoc from '../../../docs/keys.md?raw';
import { KEYS, t } from '../copy';
import { ATLAS } from '../data/atlas';
import { FOLLOW, KEY_TRACKER_SLUG } from '../data/follow';
import { TRACKER, type TrackedMultisig } from '../data/keys';
import raw from '../data/keys.json';
import type { ControllerFacts, MemberKind } from '../lib/authority/index.mjs';
import { longDate } from '../lib/format';
import { followUrl, WATCH_BOT } from '../lib/links';
import { signerFingerprint } from '../lib/signerFingerprint';
import { riskWordingHits } from '../riskWording';
import { textOf } from '../testText';
import { Keys } from './Keys';
import { liveCount, matchTeams, stateText, TEAMS, whoText } from './keysFacts';
import { Overview } from './Overview';

const HTML = renderToStaticMarkup(<Keys />);
const TEXT = textOf(HTML);
const { programs: P, multisigs: M, keys: K } = TRACKER.totals;

describe('the key tracker page', () => {
  it('opens with the count of the file, its date, and that it is being read again', () => {
    expect(TEXT).toContain(`${M.with_a_post_quantum_member} of ${M.total}${t('keysCountLine')}${M.with_a_post_quantum_member === 0 ? t('keysZero') : ''}${t('keysReading', { date: longDate(TRACKER.read_at) })}`);
    expect(TEXT).not.toMatch(/\{\w+\}|undefined|NaN/);
  });

  it('has a button that follows every multisig of the page in Telegram, and says how access works', () => {
    expect(HTML).toContain(`href="${followUrl(WATCH_BOT!, KEY_TRACKER_SLUG)}"`);
    expect(TEXT).toContain(t('keysFollow', { n: M.total, limit: FOLLOW.addresses_per_chat }));
    expect(TEXT).toContain('closed beta');
  });

  it('shows every program once, with who approves and the kind of key', () => {
    expect(HTML.match(/class="q-keyline"/g)).toHaveLength(P.total);
    expect(TEXT).toContain(t('keysShown', { n: P.total, total: P.total }));
    for (const p of TRACKER.programs) expect(TEXT).toContain(`${p.label}${whoText(p)}${stateText(p)}`);
  });

  it('says that Ed25519 is the normal case, that not determined is about the read, and never answers a name with a no', () => {
    expect(TEXT).toContain('an Ed25519 key here is not a flaw');
    expect(TEXT).toContain(t('keysMethodUnknown'));
    for (const p of TRACKER.programs) expect(stateText(p)).not.toMatch(/^no$|not post-quantum|missing/i);
    expect(riskWordingHits(TEXT)).toEqual([]);
    expect(riskWordingHits(KEYS.filter((k) => k.startsWith('keys')).map((k) => t(k)).join('\n'))).toEqual([]);
  });

  // The sentence on the keys says that none is post-quantum. A read that finds one needs a new sentence, so it has to fail here.
  it('has a sentence on the signer keys that matches the read', () => {
    expect(K.pq_account).toBe(0);
    expect(TEXT).toContain(`Of the ${K.total} signer keys read, ${K.ed25519_key} are Ed25519 keys and none is a known post-quantum account.`);
  });

  it('explains why the Atlas has smaller totals', () => {
    expect(TEXT).toContain(`the ${ATLAS.totals.programs} programs of the Atlas and ${P.total - ATLAS.totals.programs} more`);
    expect(HTML).toContain('href="/qday"');
  });

  it('is on the home page with the same count, its date and what is not determined', () => {
    const html = renderToStaticMarkup(<Overview />);
    expect(html).toMatch(/<a [^>]*href="\/keys"[^>]*class="[^"]*q-tally|<a [^>]*class="[^"]*q-tally[^"]*"[^>]*href="\/keys"/);
    expect(textOf(html)).toContain(`${M.with_a_post_quantum_member} of ${M.total}${t('overviewKeysLine')}`);
    expect(textOf(html)).toContain(`${P.total} programs, read on ${longDate(TRACKER.read_at)}.${M.not_determined ? ` Not determined: ${M.not_determined}.` : ''}`);
  });
});

describe('the filter', () => {
  const count = (teams: ReturnType<typeof matchTeams>) => teams.reduce((n, x) => n + x.programs.length, 0);

  it('splits the list into the programs of the Atlas and the others', () => {
    expect(count(matchTeams('', 'all'))).toBe(P.total);
    expect(count(matchTeams('', 'atlas'))).toBe(ATLAS.totals.programs);
    expect(count(matchTeams('', 'other'))).toBe(P.total - ATLAS.totals.programs);
  });

  it('finds a team, a program and a whole address, in any case for names', () => {
    expect(matchTeams(' METAPLEX ', 'all').map((x) => x.name)).toEqual(['Metaplex']);
    const { id, group } = TRACKER.programs.find((p) => p.group)!;
    expect(matchTeams(id, 'all')[0].programs.map((p) => p.id)).toEqual([id]);
    expect(count(matchTeams(group!, 'all'))).toBe(TRACKER.programs.filter((p) => p.group === group).length);
    expect(matchTeams('no such program', 'all')).toEqual([]);
  });

  it('lists the teams by name, whatever the case', () => {
    const names = TEAMS.map((x) => x.name.toLowerCase());
    expect(names).toEqual([...names].sort());
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('the count made from a read in the browser', () => {
  const facts = (members: [string, MemberKind][]) =>
    ({ type: 'squads_v3', program: 'p', multisig: 'm', threshold: 1, authorityIndex: 1, members: members.map(([address, kind]) => ({ address, kind, initiate: true, vote: true, execute: true })) }) as ControllerFacts;
  const row = async (address: string, members: string[], answer: TrackedMultisig['post_quantum_member']): Promise<TrackedMultisig> =>
    ({ address, type: 'squads_v3', threshold: 1, voters: 1, members: members.length, time_lock_seconds: null, signer_fingerprint: await signerFingerprint(members), post_quantum_member: answer, programs: 1 });
  const at = 1;

  it('keeps the answers of the file where the signers are the same', async () => {
    const rows = [await row('A', ['x', 'y'], 'no'), await row('B', ['z'], 'yes'), await row('C', ['w'], 'not_determined')];
    const read = new Map([['A', facts([['y', 'single_key'], ['x', 'single_key']])], ['B', facts([['z', 'pda']])], ['C', facts([['w', 'pda']])]]);
    expect(await liveCount({ slot: 9, facts: read }, at, rows)).toEqual({ total: 3, pq: 1, undetermined: 1, changed: 0, slot: 9, at });
  });

  it('never calls a new signer post-quantum: Ed25519 keys only is none, anything else is not determined', async () => {
    const rows = [await row('A', ['x'], 'yes'), await row('B', ['z'], 'no')];
    const read = new Map([['A', facts([['new', 'single_key']])], ['B', facts([['z', 'single_key'], ['new', 'pda']])]]);
    expect(await liveCount({ slot: 9, facts: read }, at, rows)).toEqual({ total: 2, pq: 0, undetermined: 1, changed: 2, slot: 9, at });
  });

  it('gives no count when a multisig is missing or is none any more', async () => {
    const rows = [await row('A', ['x'], 'no')];
    expect(await liveCount({ slot: 9, facts: new Map() }, at, rows)).toBeNull();
    expect(await liveCount({ slot: 9, facts: new Map([['A', null]]) }, at, rows)).toBeNull();
  });
});

describe('docs/keys.md', () => {
  const objects = (value: unknown): object[] => (value && typeof value === 'object' ? (Array.isArray(value) ? value.slice(0, 200).flatMap(objects) : [value, ...Object.values(value).flatMap(objects)]) : []);

  it('explains every field of keys.json', () => {
    for (const name of new Set(objects(raw).flatMap(Object.keys))) expect(keysDoc, name).toContain(`\`${name}\``);
  });

  it('holds no figure or slot of the current read, which a rerun would make wrong', () => {
    for (const { slot } of raw.history) expect(keysDoc).not.toContain(String(slot));
    expect(keysDoc).not.toMatch(/\b\d+ (of \d+ )?(protocols|programs|multisigs|signer keys|keys)\b/i);
  });
});
