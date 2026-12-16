import { describe, expect, it } from 'vitest';
import pqDoc from '../../docs/pq-migration.md?raw';
import raw from './data/pq.json';

// docs/pq-migration.md explains the part of /qday that is read from the chain: every step and every field of pq.json, and
// nothing that a new read changes.

const objects = (value: unknown): object[] => (value && typeof value === 'object' && !Array.isArray(value) ? [value, ...Object.values(value).flatMap(objects)] : []);

/** The rows of the table under "Fields of pq.json": the names in the first cell, and the whole row. */
const FIELDS = pqDoc
  .replace(/\r\n/g, '\n')
  .split(/^## /m)
  .find((s) => s.startsWith('Fields of'))!
  .split('\n')
  .filter((line) => line.startsWith('| `'))
  .map((row) => ({ names: [...row.split('|')[1].matchAll(/`(\w+)`/g)].map((m) => m[1]), row }));

describe('docs/pq-migration.md', () => {
  it('explains every field of pq.json in its field table, and no field that is not there', () => {
    expect(FIELDS.flatMap((f) => f.names).sort()).toEqual(Object.keys(raw).sort());
    for (const { names, row } of FIELDS) {
      if (names.includes('history')) continue;
      for (const name of names) for (const inner of new Set(objects(raw[name as keyof typeof raw]).flatMap(Object.keys))) expect(row, `${name}.${inner}`).toContain(`\`${inner}\``);
    }
  });

  it('holds no figure, date or slot of the current read, which a rerun would make wrong', () => {
    for (const { slot, atlas_slot, read_at } of raw.history)
      for (const s of [slot, atlas_slot].flatMap((n) => [String(n), n.toLocaleString('en-US')]).concat(read_at.slice(0, 10))) expect(pqDoc).not.toContain(s);
    expect(pqDoc).not.toMatch(/\b\d+ (of \d+ )?(protocols|programs|multisigs|signer keys|keys)\b/i);
  });

  it('pins the registry to one commit, and says that a registration is not protection', () => {
    expect(new Set(pqDoc.match(/\b[0-9a-f]{40}\b/g))).toEqual(new Set(['359cd0b287ec8c6407c0c5d64109d40a0a21b041']));
    expect(pqDoc).toContain('### Why a registration is not protection');
    expect(pqDoc).toContain('The Ed25519 key still signs alone.');
  });

  it('names the scripts and files that exist', () => {
    const files = Object.keys({ ...import.meta.glob('../scripts/*.mjs'), ...import.meta.glob(['./*.ts', './data/*', './components/*', './lib/authority/*']) }).map((p) => p.replace('../', 'app/').replace('./', 'app/src/'));
    for (const [, path] of pqDoc.matchAll(/`(app\/[\w./-]+)`/g)) expect(files).toContain(path);
    for (const [, path] of pqDoc.matchAll(/^node (scripts\/[\w.-]+)/gm)) expect(files).toContain(`app/${path}`);
  });
});
