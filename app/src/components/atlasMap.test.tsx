import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS, GROUPS, PROGRAMS, protocolsOn, type Group, type Program } from '../data/atlas';
import { textOf } from '../testText';
import { sharedPrograms } from './atlasFacts';
import { changeKinds, changeText, firstProgram, mapHash, placeOf, programName, shortName, startPlace, wirePath } from './atlasMap';
import { ProgramHistory } from './ProgramHistory';
import historySource from './ProgramHistory.tsx?raw';
import { ProtocolMap } from './ProtocolMap';
import mapSource from './ProtocolMap.tsx?raw';

describe('names for the map', () => {
  it('leave out the word program and give a staked SOL its token, and stay unique within a protocol', () => {
    for (const p of ATLAS.programs) expect(programName(p)).not.toMatch(/ program\b/);
    expect(shortName({ name: 'Helius Staked SOL (hSOL)' })).toBe('hSOL');
    expect(shortName({ name: 'Kamino' })).toBe('Kamino');
    expect(new Set(ATLAS.protocols.map(shortName)).size).toBe(ATLAS.protocols.length);
    for (const p of ATLAS.protocols) expect(new Set(p.programs.map((x) => programName(PROGRAMS.get(x.id)!))).size, p.name).toBe(p.programs.length);
  });
});

describe('a place on the map', () => {
  it('survives the trip through the URL, for every program of every protocol', () => {
    for (const protocol of ATLAS.protocols)
      for (const { id } of protocol.programs) expect(placeOf(mapHash(protocol.slug, id))).toEqual({ protocol, program: PROGRAMS.get(id) });
  });

  it('opens a protocol at its own first program when the fragment names another one or none', () => {
    const [a, b] = ATLAS.protocols;
    const foreign = b.programs.find((x) => !a.programs.some((y) => y.id === x.id))!;
    for (const hash of [`#map=${a.slug}`, mapHash(a.slug, foreign.id)]) expect(placeOf(hash)).toEqual({ protocol: a, program: firstProgram(a) });
  });

  it('is not named by any other fragment', () => {
    for (const hash of ['', '#', `#${ATLAS.protocols[0].slug}`, '#atlas-lookup', '#map=', '#map=nobody', `#a=${ATLAS.programs[0].id}`, '#map=<b>']) expect(placeOf(hash), hash).toBeNull();
  });

  it('starts at the program most protocols rely on of those that a listed protocol runs, at that protocol', () => {
    const { program, protocol } = startPlace();
    const own = (id: string) => ATLAS.protocols.some((p) => p.programs.some((x) => x.id === id && x.relation === 'own'));
    expect(program).toBe(sharedPrograms().find((s) => own(s.program.id))!.program);
    expect(protocol.programs.find((x) => x.id === program.id)?.relation).toBe('own');
  });
});

describe('the map', () => {
  const place = startPlace();
  const html = renderToStaticMarkup(<ProtocolMap place={place} go={() => {}} />);
  const text = textOf(html);

  it('shows every program of the protocol, and every other protocol on the chosen one', () => {
    for (const { id } of place.protocol.programs) expect(text).toContain(programName(PROGRAMS.get(id)!));
    const peers = protocolsOn(place.program.id).filter((p) => p !== place.protocol);
    expect(html.match(/q-peer"/g)).toHaveLength(peers.length);
    for (const p of peers) expect(html).toContain(`title="${p.name}"`);
    expect(text).toContain(t('mapLinked', { n: peers.length + 1 }));
  });

  it('marks one program as chosen and says what a link does not mean', () => {
    expect(html.match(/aria-pressed="true" class="q-choice"/g)).toHaveLength(1);
    expect(text).toContain(t('mapFoot'));
  });

  it('draws a line from the right edge to the left one, and on a phone down a rail beside the boxes', () => {
    const from = { left: 0, top: 0, width: 100, height: 40 };
    expect(wirePath(from, { left: 200, top: 100, width: 100, height: 40 }, false, true)).toBe('M100 20 C150 20 150 120 200 120');
    expect(wirePath(from, { left: 0, top: 90, width: 100, height: 40 }, true, false)).toBe('M50 40 C50 65 50 65 50 90');
    expect(wirePath(from, { left: 45, top: 140, width: 50, height: 40 }, true, true)).toMatch(/^M50 40 v10 .* V148 Q20 160 32 160 H45$/);
  });
});

describe('what changed on a program', () => {
  it('adds up to the totals of the data', () => {
    const of = (kind: string) => ATLAS.programs.filter((p) => (changeKinds(p) as string[]).includes(kind));
    expect(of('redeployed')).toHaveLength(ATLAS.totals.programs_redeployed);
    expect(of('authority')).toHaveLength(ATLAS.totals.programs_with_a_new_authority);
    expect(new Set(of('signers').map((p) => p.control.group)).size).toBe(ATLAS.totals.groups_with_changed_signers);
  });

  it('never calls an undetermined change no change', () => {
    for (const p of ATLAS.programs) {
      const text = changeText(p);
      const group = p.control.group ? GROUPS.get(p.control.group) : undefined;
      if (group?.before && group.signers_changed === null) expect(text).toContain(t('histUnknownSigners'));
      expect(text === t('histNothing')).toBe(p.changes !== null && changeKinds(p).length === 0 && !(group?.before && group.signers_changed === null));
    }
    expect(changeText({ ...ATLAS.programs[0], changes: null })).toBe(t('histNew'));
  });

  it('names new settings of a multisig that kept its signers', () => {
    const group = ATLAS.groups.find((g) => g.before && g.signers_changed === false && g.threshold !== null)!;
    const program = { ...ATLAS.programs.find((p) => p.control.group === group.address)!, changes: { redeployed: false, authority: null } } as Program;
    const after = (change: Partial<Group>) => changeText(program, new Map([[group.address, { ...group, before: { ...group.before!, ...change } } as Group]]));
    expect(after({})).toBe(t('histNothing'));
    for (const change of [{ threshold: 99 }, { time_lock_seconds: 99 }, { config_authority_kind: 'single_key' as const }]) {
      if (Object.entries(change).every(([k, v]) => group[k as keyof Group] === v)) continue;
      expect(after(change)).toBe(t('histDidSettings'));
    }
  });

  it('marks a controller that was inferred, in the history and on the map', () => {
    const inferred = ATLAS.programs.filter((p) => p.control.evidence === 'inferred');
    expect(inferred.length).toBeGreaterThan(0);
    for (const source of [mapSource, historySource]) expect(source).toMatch(/evidence === 'inferred' && ` · \$\{t\('atlasInferred'\)\}`/);
  });

  it('is listed with the changed programs first', () => {
    const html = renderToStaticMarkup(<ProgramHistory />);
    const rows = html.split('<li class="q-record">').slice(1);
    expect(rows).toHaveLength(8);
    expect(textOf(html)).toContain(t('histMore', { n: ATLAS.programs.length }));
    // After a quiet week fewer than eight programs have changed.
    const changed = ATLAS.programs.filter((p) => changeKinds(p).length > 0).length;
    for (const row of rows.slice(0, changed)) expect(textOf(row)).not.toContain(t('histNothing'));
  });
});
