// docs/developers/README.md and its examples, offline: the guide names every field of atlas.json, its quick start is the
// file it runs, the examples describe every program of the file in the site's words, their links are the site's, and their
// decoders agree with the engine's on recorded mainnet accounts. This file is .mjs so that tsc needs no declarations for the
// engine's modules, nor for the examples, which import each other with their .ts extension.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { links } from '../../../docs/developers/examples/atlas.ts';
import { describeProgram, durationText, explorerRows, walletNotice } from '../../../docs/developers/examples/describe.ts';
import { decodeProgram, decodeProgramData, decodeSquadsV3, decodeSquadsV4, PUBLIC_RPC, rpcLabel, signerFingerprint } from '../../../docs/developers/examples/verify.ts';
import { base64ToBytes } from '../lib/authority/bytes.mjs';
import { decodeProgramAccount, decodeProgramData as engineProgramData } from '../lib/authority/program.mjs';
import { decodeSquadsV3 as engineV3, decodeSquadsV4 as engineV4, SQUADS_PERMISSIONS } from '../lib/authority/squads.mjs';
import { durationText as siteDuration } from '../lib/format.ts';
import { followUrl, SITE_URL, WATCH_BOT, watchUrl } from '../lib/links.ts';
import { PATHS, protocolPath } from '../lib/router.tsx';
import { signerFingerprint as siteFingerprint } from '../lib/signerFingerprint.ts';
import { riskWordingHits } from '../riskWording.ts';
import { ATLAS } from './atlas.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guide = read('../../../docs/developers/README.md');
const fixtures = JSON.parse(read('../lib/authority/fixtures/selftest-accounts.json')).accounts;
const recorded = (role) => Object.entries(fixtures).filter(([, a]) => a.role === role).map(([address, a]) => ({ address, owner: a.owner, bytes: base64ToBytes(a.data) }));

/** Every key that occurs in a value, at any depth; the items of an array count as the array's. */
function keysOf(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysOf(v, out);
    }
  }
  return out;
}

describe('the developer guide', () => {
  it('names every field of atlas.json in code font', () => {
    const missing = [...keysOf(ATLAS)].filter((k) => !new RegExp(`\`([\\w.\\[\\]]+\\.)?${k}\``).test(guide));
    expect(missing).toEqual([]);
  });

  it('shows the quick start as the file runs it', () => {
    const block = /`quickstart\.ts` holds everything it needs:\n\n```ts\n([\s\S]*?)```/.exec(guide)?.[1];
    expect(block).toBe(read('../../../docs/developers/examples/quickstart.ts'));
  });

  it('states the counts of the file it describes', () => {
    expect(guide).toContain(`${ATLAS.totals.protocols} large Solana DeFi protocols`);
  });
});

describe('the examples', () => {
  const facts = ATLAS.programs.map((p) => [p, describeProgram(ATLAS, p.id)]);
  const words = (f) => [f.who, f.timeLock, f.config, f.inferred, f.deployed, f.changed, f.readOn].filter(Boolean);

  it('describe every program, with no empty or missing value and no risk wording', () => {
    for (const [p, f] of facts) {
      expect(f, p.id).not.toBeNull();
      const rows = explorerRows(ATLAS, p.id);
      const text = [...words(f), ...rows.flat(), ...walletNotice(ATLAS, [p.id])].join('\n');
      expect(text, p.id).not.toMatch(/\b(undefined|null|NaN)\b/);
      expect(riskWordingHits(text), p.id).toEqual([]);
    }
  });

  it('say who can upgrade, the time lock and the config authority as the kind and the counts read', () => {
    for (const [p, f] of facts) {
      const c = p.control;
      const multisig = ['squads_v4', 'squads_v3', 'coral'].includes(c.kind);
      if (multisig) expect(f.who, p.id).toContain(`${c.threshold} of ${c.voters} must approve`);
      if (c.members > c.voters) expect(f.who, p.id).toContain(`${c.members - c.voters} member`);
      expect(f.timeLock === null, p.id).toBe(c.kind === 'key' || c.kind === 'none');
      if (c.kind === 'squads_v4') expect(f.timeLock, p.id).toBe(c.time_lock_seconds > 0 ? `${siteDuration(c.time_lock_seconds)} time lock` : 'No time lock');
      if (c.kind === 'governance' || c.kind === 'program') expect(f.timeLock, p.id).toBe('Time lock not determined');
      expect(f.config !== null, p.id).toBe(c.config_authority_kind !== null);
      expect(f.inferred !== null, p.id).toBe(c.evidence === 'inferred');
    }
  });

  it('give no line, and no warning, for a program the Atlas does not have', () => {
    expect(describeProgram(ATLAS, '11111111111111111111111111111111')).toBeNull();
    expect(walletNotice(ATLAS, ['11111111111111111111111111111111'])).toEqual([]);
  });

  it('state a time lock as the site does', () => {
    for (const s of [0, 1, 59, 60, 3599, 3600, 3661, 21600, 86400, 90061, 172799, 172800, 183600, 604800]) expect(durationText(s), String(s)).toBe(siteDuration(s));
  });

  it('never print the address of a private RPC endpoint, which often holds an API key', () => {
    expect(rpcLabel(PUBLIC_RPC)).toBe(PUBLIC_RPC);
    expect(rpcLabel('https://key-in-host.example-rpc.com/v2/SECRET?api-key=SECRET')).not.toMatch(/SECRET|example-rpc/);
    for (const file of ['sanctum.ts', 'verify.ts', 'describe.ts', 'atlas.ts']) {
      expect(read(`../../../docs/developers/examples/${file}`), file).not.toMatch(/(console\.\w+|Error)\([^\n]*\$\{rpc\}/);
    }
  });

  it('link to the pages the site serves', () => {
    const { slug } = ATLAS.protocols[0];
    const id = ATLAS.programs[0].id;
    expect(links.protocol(slug)).toBe(SITE_URL + protocolPath(slug));
    expect(links.atlasEntry(slug)).toBe(`${SITE_URL}${PATHS.atlas}#${slug}`);
    expect(links.watch(id)).toBe(watchUrl(WATCH_BOT, id));
    expect(links.follow(slug)).toBe(followUrl(WATCH_BOT, slug));
    expect(links.scan(id)).toBe(`${SITE_URL}/#a=${id}`);
  });
});

describe('the decoders of verify.ts agree with the engine on recorded mainnet accounts', () => {
  it('program accounts', () => {
    for (const a of recorded('program')) expect(decodeProgram(a.bytes), a.address).toEqual(decodeProgramAccount(a.bytes));
  });

  it('ProgramData accounts', () => {
    for (const a of recorded('program_data')) {
      const engine = engineProgramData(a.bytes);
      expect(decodeProgramData(a.bytes), a.address).toEqual({ slot: Number(engine.deploySlot), authority: engine.authority });
    }
  });

  it('Squads v4 multisigs, with the fingerprint the site computes', async () => {
    const all = recorded('squads_v4');
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      const engine = engineV4(a);
      const mine = decodeSquadsV4(a.bytes);
      expect(mine, a.address).toEqual({
        threshold: engine.threshold,
        voters: engine.members.filter((m) => m.mask & SQUADS_PERMISSIONS.vote).length,
        members: engine.members.map((m) => m.key),
        timeLockSeconds: engine.timeLockSeconds,
        configAuthority: engine.configAuthority,
      });
      expect(await signerFingerprint(mine.members)).toBe(await siteFingerprint(mine.members));
    }
  });

  it('Squads v3 multisigs', () => {
    const all = recorded('squads_v3');
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      const engine = engineV3(a);
      expect(decodeSquadsV3(a.bytes), a.address).toEqual({ threshold: engine.threshold, voters: engine.keys.length, members: engine.keys, timeLockSeconds: null, configAuthority: null });
    }
  });
});
