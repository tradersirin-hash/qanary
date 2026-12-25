import { describe, expect, it } from 'vitest';
import { ATLAS, PROGRAMS } from './atlas';
import { FOLLOW, KEY_TRACKER_SLUG } from './follow';
import { TRACKER } from './keys';

// follow.json against atlas.json, whose entries show the two side by side, and keys.json. watch/test/scripts.test.mjs checks
// the file against its script; this one fails when only the Atlas or the key tracker has new data.

describe('follow.json', () => {
  it('has the protocols of the Atlas and no other', () => {
    expect(Object.keys(FOLLOW.protocols).sort()).toEqual(ATLAS.protocols.map((p) => p.slug).sort());
  });

  it('counts the listed programs that something can upgrade, and at least every multisig the Atlas names behind them', () => {
    for (const { slug, programs } of ATLAS.protocols) {
      const { programs: n, multisigs } = FOLLOW.protocols[slug]!;
      const controls = programs.map(({ id }) => PROGRAMS.get(id)!.control).filter((c) => c.kind !== 'none');
      expect(n, slug).toBe(controls.length);
      // The others stand behind stake pools, which the Atlas does not read. A governance account is not followed.
      expect(multisigs, slug).toBeGreaterThanOrEqual(new Set(controls.filter((c) => c.kind !== 'governance').flatMap((c) => c.group ?? [])).size);
    }
  });

  it('covers every multisig of the key tracker with one follow, within the limit of one chat', () => {
    expect(FOLLOW.key_tracker).toEqual({ multisigs: TRACKER.multisigs.length });
    expect(TRACKER.multisigs.length).toBeLessThanOrEqual(FOLLOW.addresses_per_chat);
    expect(FOLLOW.protocols).not.toHaveProperty(KEY_TRACKER_SLUG);
  });

  it('holds counts alone, and a limit that every protocol fits', () => {
    expect(Object.keys(FOLLOW)).toEqual(['addresses_per_chat', 'key_tracker', 'protocols']);
    for (const [slug, counts] of Object.entries(FOLLOW.protocols)) {
      expect(Object.keys(counts!), slug).toEqual(['programs', 'pools', 'multisigs']);
      for (const n of Object.values(counts!)) expect(Number.isInteger(n) && n >= 0, slug).toBe(true);
      expect(counts!.programs + counts!.pools, slug).toBeLessThanOrEqual(FOLLOW.addresses_per_chat);
    }
  });
});
