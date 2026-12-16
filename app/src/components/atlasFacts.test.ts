import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { t } from '../copy';
import { ATLAS, GROUPS, PROGRAMS, type Control, type Group, type Program } from '../data/atlas';
import type { Authority, Member, ProgramControl, SolanaReport, ThresholdController } from '../lib/solana';
import {
  approvalNotes,
  approvalText,
  changeLines,
  changes,
  compareWithSnapshot,
  controlBlocks,
  deployText,
  isMultisig,
  matchProtocols,
  programBehind,
  runnerOf,
  sharedKeyLines,
  sharedPrograms,
  signersText,
  SINCE,
  timeLockText,
  type Change,
} from './atlasFacts';

const control = (c: Partial<Control>): Control => ({
  kind: 'squads_v4', threshold: 3, voters: 5, members: 5, time_lock_seconds: 0, config_authority_kind: null,
  group: null, controller_program: null, config_authority_control: null, evidence: 'derived', ...c,
});

describe('shared programs', () => {
  const shared = sharedPrograms();

  it('are the programs of the data that more than one protocol runs or uses', () => {
    expect(shared).toHaveLength(ATLAS.totals.programs_used_by_several_protocols);
    for (const s of shared) expect(s.protocols.length, s.program.label).toBeGreaterThan(1);
    expect(new Set(shared.flatMap((s) => s.protocols.map((p) => p.protocol.slug))).size).toBe(ATLAS.totals.protocols_on_those_programs);
  });

  it('come most protocols first, then by name, and list their protocols in alphabetical order', () => {
    for (const [i, s] of shared.entries()) {
      const next = shared[i + 1];
      if (next) {
        expect(s.protocols.length).toBeGreaterThanOrEqual(next.protocols.length);
        if (s.protocols.length === next.protocols.length) expect(s.program.label.toLowerCase() < next.program.label.toLowerCase()).toBe(true);
      }
      const names = s.protocols.map((p) => p.protocol.name.toLowerCase());
      expect(names).toEqual([...names].sort());
    }
  });

  it('say which protocol runs the program, and at most one does', () => {
    for (const s of shared) {
      const runs = s.protocols.filter((p) => p.runs).map((p) => p.protocol);
      expect(runs.length, s.program.label).toBeLessThanOrEqual(1);
      expect(runs[0] ?? null).toBe(runnerOf(s.program.id));
    }
  });
});

describe('who can upgrade a program', () => {
  it('counts the members that can vote', () => {
    expect(approvalText(control({ voters: 6, members: 8 }))).toBe('3 of 6 must approve');
    expect(approvalNotes(control({ voters: 6, members: 8 }))).toEqual(['2 members cannot vote']);
    expect(approvalNotes(control({ voters: 7, members: 8 }))).toEqual(['1 member cannot vote']);
    expect(approvalNotes(control({}))).toEqual([]);
  });

  it('names a config authority, which can change the multisig without a vote', () =>
    expect(approvalNotes(control({ config_authority_kind: 'pda' }))).toEqual([t('atlasConfigPda')]));

  it('tells "no time lock" from "this kind has none" and from "not determined"', () => {
    expect(timeLockText(control({ time_lock_seconds: 86_400 }))).toBe('24 h time lock');
    expect(timeLockText(control({ time_lock_seconds: 0 }))).toBe(t('atlasLockNone'));
    expect(timeLockText(control({ kind: 'squads_v3', time_lock_seconds: null }))).toBe(t('atlasLockNoneType'));
    const unknown = { threshold: null, voters: null, members: null, time_lock_seconds: null };
    expect(timeLockText(control({ kind: 'governance', ...unknown }))).toBe(t('atlasLockUnknown'));
    expect(timeLockText(control({ kind: 'program', ...unknown }))).toBe(t('atlasLockUnknown'));
    expect(timeLockText(control({ kind: 'none', ...unknown }))).toBeNull();
  });

  it('claims no approvals it does not know', () => {
    const unknown = { threshold: null, voters: null, members: null, time_lock_seconds: null };
    expect(approvalText(control({ kind: 'program', ...unknown }))).toBe(t('atlasApproveUnknown'));
    expect(approvalText(control({ kind: 'governance', ...unknown }))).toBe(t('atlasApproveDao'));
    expect(approvalText(control({ kind: 'key', ...unknown }))).toBe(t('atlasApproveKey'));
  });

  it('names each other multisig that holds some of the same signer keys, in both directions', () => {
    for (const g of ATLAS.groups) {
      const lines = sharedKeyLines(g);
      expect(lines).toHaveLength(g.shared_keys.length);
      g.shared_keys.forEach((s, i) => {
        const other = GROUPS.get(s.group)!;
        expect(lines[i]).toMatch(new RegExp(`^${s.keys} of its ${g.members} signer keys also sits? on`));
        expect(lines[i]).toContain(programBehind(other).label);
        expect(other.shared_keys.find((x) => x.group === g.address)?.keys).toBe(s.keys);
      });
    }
  });
});

describe('a protocol', () => {
  it('lists each of its programs once, under the controller that can upgrade it', () => {
    for (const p of ATLAS.protocols) {
      const blocks = controlBlocks(p);
      expect(blocks.flatMap((b) => b.programs.map((x) => x.program.id)).sort(), p.name).toEqual(p.programs.map((x) => x.id).sort());
      for (const b of blocks) for (const { program } of b.programs) expect(program.control.group ?? null).toBe(b.group?.address ?? null);
    }
  });

  it('is found by part of its name or by the whole address of one of its programs, never by part of an address', () => {
    const p = ATLAS.protocols.find((x) => x.programs.length > 1)!;
    expect(matchProtocols(`  ${p.name.slice(0, 5).toUpperCase()} `)).toContain(p);
    expect(matchProtocols(p.programs[0].id)).toContain(p);
    expect(matchProtocols(p.programs[0].id.slice(0, 20))).toEqual([]);
    expect(matchProtocols('')).toEqual(ATLAS.protocols);
  });

  it('states a deploy date, or the slot when the block time is not known, or nothing', () => {
    const [p] = ATLAS.programs;
    expect(deployText({ ...p, last_deploy_date: '2026-12-07', last_deploy_slot: 1 })).toBe('Last deployed 7 December 2026');
    expect(deployText({ ...p, last_deploy_date: null, last_deploy_slot: 1234567 })).toBe('Last deployed at slot 1,234,567');
    expect(deployText({ ...p, last_deploy_date: null, last_deploy_slot: null })).toBeNull();
  });
});

describe('what changed', () => {
  it('has one entry per new authority and per multisig with changed signers, by protocol name', () => {
    const list = changes();
    expect(list.filter((c) => c.kind === 'authority')).toHaveLength(ATLAS.totals.programs_with_a_new_authority);
    expect(list.filter((c) => c.kind === 'signers' && c.group.signers_changed)).toHaveLength(ATLAS.totals.groups_with_changed_signers);
    const names = list.map((c) => (c.protocol?.name ?? c.program.label).toLowerCase());
    expect(names).toEqual([...names].sort());
  });

  // A group whose signers stayed the same, so every difference below is the test's own.
  const steady = ATLAS.groups.find((g) => isMultisig(g) && g.before && g.signers_changed === false)!;
  const changesOf = (g: Group) => changes({ programs: [], groups: [g] });
  const linesOf = (g: Group) => changeLines(changesOf(g)[0] as Extract<Change, { kind: 'signers' }>);

  it('lists a multisig whose threshold or time lock moved although its signers did not', () => {
    expect(changesOf(steady)).toEqual([]);
    const lines = linesOf({ ...steady, threshold: 3, voters: 7, members: 7, time_lock_seconds: 86_400, before: { ...steady.before!, threshold: 2, voters: 7, members: 7, time_lock_seconds: 0 } });
    expect(lines).toEqual(['Approvals needed: 2 of 7 before, 3 of 7 now.', 'Time lock: none before, 24 h now.']);
  });

  it('says how many signers were added and removed, and that the approvals stayed', () => {
    const same = { threshold: 4, voters: 6, members: 6 };
    const g = { ...steady, ...same, before: { ...steady.before!, ...same }, signers_changed: true, signers_added: 1, signers_removed: 1 };
    expect(linesOf(g)).toEqual(['Signers added: 1, removed: 1.', 'Approvals needed: 4 of 6, as before.']);
    expect(linesOf({ ...g, signers_added: null, signers_removed: null })[0]).toBe(t('atlasChangeSignersSome'));
  });

  it('never turns an unknown signer change into "same signers"', () => {
    expect(signersText({ ...steady, signers_changed: null })).toBe(t('atlasSignersUnknown', { since: SINCE }));
    expect(signersText(steady)).toBe(t('atlasSignersSame', { since: SINCE }));
  });
});

describe('a check on chain', () => {
  const v4 = ATLAS.programs.find((p) => p.control.kind === 'squads_v4' && isMultisig(p.control) && p.control.voters === p.control.members)!;
  const ADDRESS = v4.id as Address;
  const report = (c: ProgramControl): SolanaReport =>
    ({ address: ADDRESS, read: { slots: { min: 5n, max: 9n }, at: 1_000, rpcHost: null, jupiter: 'none' }, kind: 'program', control: c }) as SolanaReport;
  const member: Member = { address: ADDRESS, kind: 'exposed', initiate: true, vote: true, execute: true };
  /** The authority and multisig the snapshot describes, with some of the multisig changed. */
  const authority = (p: Program, change: Partial<ThresholdController> = {}): Authority => ({
    address: p.authority as Address,
    kind: 'pda',
    controller: {
      type: 'squads_v4', program: ADDRESS, multisig: p.control.group as Address, role: 'vault', index: 0, threshold: p.control.threshold!,
      members: Array.from({ length: p.control.members! }, () => member), memberKeys: p.control.threshold, timeLockSeconds: p.control.time_lock_seconds,
      configAuthority: null, found: { source: 'known' }, ...change,
    },
  });
  const differing = (c: ReturnType<typeof compareWithSnapshot>) => c.facts.filter((f) => f.state === 'differs').map((f) => f.label);

  it('finds every fact of an unchanged program the same, and keeps the slot and time of the read', () => {
    const c = compareWithSnapshot(v4, report(authority(v4)));
    expect(c).toMatchObject({ result: 'same', slot: 9n, at: 1_000 });
    expect(c.facts.map((f) => f.label)).toEqual(['upgradeAuthority', 'atlasApprovals', 'rowMembers', 'axisTimeLock']);
  });

  it('names what differs: threshold, members, time lock, upgrade authority', () => {
    expect(differing(compareWithSnapshot(v4, report(authority(v4, { threshold: v4.control.threshold! + 1 }))))).toEqual(['atlasApprovals']);
    const observers = Array.from({ length: v4.control.members! + 1 }, (_, i) => ({ ...member, vote: i > 0 }));
    expect(differing(compareWithSnapshot(v4, report(authority(v4, { members: observers }))))).toEqual(['rowMembers']);
    expect(differing(compareWithSnapshot(v4, report(authority(v4, { timeLockSeconds: 7_777_777 }))))).toEqual(['axisTimeLock']);
    const moved = compareWithSnapshot(v4, report({ ...authority(v4)!, address: ADDRESS }));
    expect([moved.result, differing(moved)]).toEqual(['differs', ['upgradeAuthority']]);
  });

  it('reports a revoked authority, a closed program and a plain key as a change, without multisig facts', () => {
    for (const c of [null, 'closed', { address: ADDRESS, kind: 'exposed' }] as ProgramControl[]) {
      const check = compareWithSnapshot(v4, report(c));
      expect([check.result, check.facts.map((f) => f.label)]).toEqual(['differs', ['upgradeAuthority']]);
    }
  });

  it('says partial, not same, when the multisig was not read', () => {
    const c = compareWithSnapshot(v4, report({ address: v4.authority as Address, kind: 'pda' }));
    expect(c.result).toBe('partial');
    expect(c.facts.filter((f) => f.state === 'not_read').map((f) => f.now)).toEqual(Array(3).fill(t('authNotRead')));
  });

  it('says not read when the program was not', () => {
    expect(compareWithSnapshot(v4, report(undefined))).toMatchObject({ result: 'not_read', facts: [] });
    expect(compareWithSnapshot(v4, { ...report(null), kind: 'nonexistent' } as never)).toMatchObject({ result: 'not_read' });
  });

  it('can compare every shared program: each is upgraded through a multisig with known counts', () => {
    for (const { program } of sharedPrograms()) expect(isMultisig(PROGRAMS.get(program.id)!.control), program.label).toBe(true);
  });
});
