import { describe, expect, it } from 'vitest';
import pqDoc from '../../docs/pq-migration.md?raw';
import { ATLAS } from './data/atlas';
import raw from './data/pq.json';
import { PLANS } from './data/pq-plans';
import rawPlans from './data/pq-plans.json';
import { longDate } from './lib/format';
import { escapeRe } from './testText';

// docs/pq-migration.md explains the first part of /qday: every step, every field of pq.json and of pq-plans.json, and nothing
// that a new read changes.

const objects = (value: unknown): object[] => (value && typeof value === 'object' && !Array.isArray(value) ? [value, ...Object.values(value).flatMap(objects)] : []);

const section = (title: string) => pqDoc.replace(/\r\n/g, '\n').split(/^## /m).find((s) => s.startsWith(title))!;
/** The rows of the field table in a section: the names in the first cell, and the whole row. */
const fieldsIn = (title: string) =>
  section(title)
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((row) => ({ names: [...row.split('|')[1].matchAll(/`(\w+)`/g)].map((m) => m[1]), row }));
const FIELDS = fieldsIn('Fields of');
const SEARCH = 'How published plans are searched for';

describe('docs/pq-migration.md', () => {
  it('explains every field of pq.json in its field table, and no field that is not there', () => {
    // The table marks these two "From schema 2 on": a file of version 1 does not have them.
    const notYet = raw.schema < 2 ? ['reviewed_programs', 'vaults'] : [];
    expect(FIELDS.flatMap((f) => f.names).sort()).toEqual([...Object.keys(raw), ...notYet].sort());
    for (const { names, row } of FIELDS) if (names.some((n) => notYet.includes(n))) expect(row).toContain('From schema 2 on');
    for (const { names, row } of FIELDS) {
      if (names.includes('history') || names.some((n) => notYet.includes(n))) continue;
      for (const name of names) for (const inner of new Set(objects(raw[name as keyof typeof raw]).flatMap(Object.keys))) expect(row, `${name}.${inner}`).toContain(`\`${inner}\``);
    }
  });

  it('holds no figure, date or slot of the current read, which a rerun would make wrong', () => {
    for (const { slot, atlas_slot, read_at } of raw.history)
      for (const s of [slot, atlas_slot].flatMap((n) => [String(n), n.toLocaleString('en-US')]).concat(read_at.slice(0, 10))) expect(pqDoc).not.toContain(s);
    expect(pqDoc).not.toMatch(/\b\d+ (of \d+ )?(protocols|programs|multisigs|signer keys|keys)\b/i);
  });

  it('explains every field of pq-plans.json, and gives the day of the search that the page shows', () => {
    expect(fieldsIn(SEARCH).flatMap((f) => f.names)).toEqual(Object.keys(rawPlans));
    expect(section(SEARCH)).toContain(`The last search was on ${longDate(PLANS.searched_at)}.`);
    expect(section(SEARCH)).toContain('That is not proof that there is none.');
    expect(section(SEARCH)).toContain('Never edit an earlier entry');
  });

  it('names no protocol of the Atlas', () => {
    for (const { name } of ATLAS.protocols)
      for (const part of name.split(/[()]/).map((s) => s.trim()).filter(Boolean)) expect(pqDoc, part).not.toMatch(new RegExp(`\\b${escapeRe(part)}\\b`));
  });

  it('pins the registry to one commit, and says that a registration is not protection', () => {
    expect(new Set(pqDoc.match(/\b[0-9a-f]{40}\b/g))).toEqual(new Set(['ebb7d735c98912594d6be158b09704afa50589ce']));
    expect(pqDoc).toContain('### Why a registration is not protection');
    expect(pqDoc).toContain('The Ed25519 key still signs alone.');
  });

  it('names the scripts and files that exist', () => {
    const files = Object.keys({ ...import.meta.glob('../scripts/*.mjs'), ...import.meta.glob(['./*.ts', './data/*', './components/*', './lib/authority/*']) }).map((p) => p.replace('../', 'app/').replace('./', 'app/src/'));
    for (const [, path] of pqDoc.matchAll(/`(app\/[\w./-]+)`/g)) expect(files).toContain(path);
    for (const [, path] of pqDoc.matchAll(/^node (scripts\/[\w.-]+)/gm)) expect(files).toContain(`app/${path}`);
  });
});
