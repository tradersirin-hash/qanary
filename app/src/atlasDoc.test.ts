import { describe, expect, it } from 'vitest';
import atlasDoc from '../../docs/atlas.md?raw';
import raw from './data/atlas.json';

// docs/atlas.md explains the data of the Atlas page: every field of atlas.json, and nothing that a new read changes.

const fields = (...objects: object[]) => [...new Set(objects.flatMap(Object.keys))];

describe('docs/atlas.md', () => {
  it('names every field of atlas.json', () => {
    const control = raw.programs.map((p) => p.control);
    const names = fields(raw, ...raw.protocols, ...raw.programs, ...control, ...raw.groups, raw.signer_key_spread[0], raw.protocols[0].programs[0], ...raw.protocols.flatMap((p) => p.note ?? []), { redeployed: 0, before: 0 });
    for (const name of names) expect(atlasDoc, name).toContain(`\`${name}\``);
  });

  it('names every kind, relation and evidence the data uses', () => {
    const used = new Set([
      ...raw.programs.flatMap((p) => [p.control.kind, p.control.evidence, p.control.config_authority_kind, p.control.config_authority_control]),
      ...raw.protocols.flatMap((p) => p.programs.map((x) => x.relation)),
    ]);
    for (const value of used) if (value) expect(atlasDoc, value).toContain(`\`${value}\``);
  });

  it('says which protocols the list leaves out, and explains each null of the time lock and of the earlier counts', () => {
    expect(atlasDoc).toContain('without centralized exchanges');
    const row = (name: string) => atlasDoc.split('\n').find((l) => l.startsWith(`| \`${name}\` |`))!;
    const names: Record<string, string> = { squads_v3: 'Squads v3', coral: 'Coral' };
    for (const { control: c } of raw.programs) if (c.time_lock_seconds === null) expect(row('time_lock_seconds')).toContain(names[c.kind] ?? `\`${c.kind}\``);
    for (const g of raw.groups) if (g.before === null && g.type === 'governance') expect(row('before')).toContain('governance account');
  });

  it('holds no figure, date or slot of the current read, which a rerun would make wrong', () => {
    const dated = [raw.slot, raw.before_slot, raw.members_slot].flatMap((n) => [String(n), n.toLocaleString('en-US')]);
    for (const s of [...dated, raw.read_at.slice(0, 10), raw.before_read_at.slice(0, 10)]) expect(atlasDoc).not.toContain(s);
    expect(atlasDoc).not.toMatch(/\b\d+ (of \d+ )?(protocols|programs|multisigs|groups|signer keys|keys)\b/i);
  });

  it('names the scripts that exist, each where it is', () => {
    const scripts = Object.keys(import.meta.glob('../scripts/*.mjs')).map((p) => p.replace('../', 'app/'));
    for (const [, path] of atlasDoc.matchAll(/`(app\/scripts\/[\w.-]+)`/g)) expect(scripts).toContain(path);
    for (const [, path] of atlasDoc.matchAll(/^node (scripts\/[\w.-]+)/gm)) expect(scripts).toContain(`app/${path}`);
  });
});
