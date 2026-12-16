import type { Address } from '@solana/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../copy';
import { ATLAS, GROUPS, PROGRAMS, type Control, type Group, type Program } from '../data/atlas';
import type { Authority, Member, ProgramControl, ScanOptions, SolanaReport, ThresholdController } from '../lib/solana';
import {
  approvalNotes,
  approvalText,
  changeLines,
  changes,
  CHECK_MS,
  checkProgram,
  compareWithSnapshot,
  controlBlocks,
  deployText,
  entryHash,
  followText,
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

  it('names a config authority, which can change the multisig without a vote of its members, and who has to approve there', () => {
    expect(approvalNotes(control({ config_authority_kind: 'single_key' }))).toEqual([t('atlasConfigKey')]);
    expect(approvalNotes(control({ config_authority_kind: 'pda', config_authority_control: 'governance' }))).toEqual([t('atlasConfigDao')]);
    expect(approvalNotes(control({ config_authority_kind: 'pda', config_authority_control: 'multisig' }))).toEqual([t('atlasConfigMultisig')]);
    // An address whose controller nobody identified says so.
    expect(approvalNotes(control({ config_authority_kind: 'pda' }))).toEqual([t('atlasConfigPda')]);
    expect(t('atlasConfigPda')).toContain('not determined');
    // Only the members' vote is left out: where a proposal has to pass, no line says that there is no vote at all.
    for (const key of ['atlasConfigKey', 'atlasConfigDao', 'atlasConfigMultisig', 'atlasConfigPda'] as const) expect(t(key)).not.toMatch(/without a vote(?! of its members)/);
  });

  it('says that a DAO is the config authority behind Drift Vaults, and that the one behind the Jito programs was not determined', () => {
    const notesOf = (slug: string) => controlBlocks(ATLAS.protocols.find((p) => p.slug === slug)!).flatMap((b) => approvalNotes(b.control));
    expect(notesOf('drift')).toContain(t('atlasConfigDao'));
    expect(notesOf('drift')).not.toContain(t('atlasConfigPda'));
    expect(notesOf('jito')).toContain(t('atlasConfigPda'));
  });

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

  it("says whose program that is when another protocol runs it and the program's name does not tell", () => {
    let named = 0;
    for (const g of ATLAS.groups) {
      const own = runnerOf(programBehind(g).id);
      const lines = sharedKeyLines(g);
      g.shared_keys.forEach((s, i) => {
        const program = programBehind(GROUPS.get(s.group)!);
        const runner = runnerOf(program.id);
        const tells = !runner || runner === own || program.label.includes(runner.name);
        expect(lines[i].endsWith(` the multisig behind ${tells ? 'the' : `${runner.name}'s`} ${program.label}.`), lines[i]).toBe(true);
        if (!tells) named++;
      });
    }
    expect(named).toBeGreaterThan(0);
    const jupiter = ATLAS.groups.find((g) => runnerOf(g.programs[0])?.slug === 'jupiter' && sharedKeyLines(g).some((l) => l.includes('Alpha Vault')))!;
    expect(sharedKeyLines(jupiter).join(' ')).toContain("the multisig behind Meteora's Alpha Vault program.");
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

  it('is found by part of its name, by part of the name of one of its programs, or by the start of a program address', () => {
    const p = ATLAS.protocols.find((x) => x.programs.length > 1)!;
    const [{ id }] = p.programs;
    expect(matchProtocols(`  ${p.name.slice(0, 5).toUpperCase()} `)).toContain(p);
    expect(matchProtocols(PROGRAMS.get(id)!.label.slice(0, 12).toUpperCase())).toContain(p);
    for (const text of [id, id.slice(0, -1), id.slice(0, 4)]) expect(matchProtocols(text), text).toEqual(ATLAS.protocols.filter((x) => x.programs.some((y) => y.id.startsWith(text)) || x.name.includes(text)));
    // An address is read in its exact case, from its start.
    expect(matchProtocols(id.slice(1))).toEqual([]);
    expect(matchProtocols(id.toLowerCase())).toEqual([]);
    expect(matchProtocols('no such protocol')).toEqual([]);
    expect(matchProtocols('')).toEqual(ATLAS.protocols);
  });

  it('is found by the words people use for it: program names, and the name its note gives', () => {
    const slugs = (text: string) => matchProtocols(text).map((p) => p.slug);
    expect(slugs('Whirlpool')).toEqual(['orca']);
    expect(slugs('klend')).toContain('kamino');
    expect(slugs('SPoo')).toEqual(ATLAS.protocols.filter((p) => p.programs.some((x) => x.id.startsWith('SPoo'))).map((p) => p.slug));
    expect(slugs('velocity')).toEqual(['drift']);
    expect(slugs('vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P')).toEqual(['drift']);
  });

  it('puts its slug into the URL when it opens, and takes out only its own when it closes', () => {
    expect(entryHash('', 'drift', true)).toBe('#drift');
    expect(entryHash('#kamino', 'drift', true)).toBe('#drift');
    expect(entryHash('#drift', 'drift', false)).toBe('');
    expect(entryHash('#kamino', 'drift', false)).toBe('#kamino');
  });

  it('states a deploy date, or the slot when the block time is not known, or nothing', () => {
    const [p] = ATLAS.programs;
    expect(deployText({ ...p, last_deploy_date: '2026-12-07', last_deploy_slot: 1 })).toBe('Last deployed 7 December 2026');
    expect(deployText({ ...p, last_deploy_date: null, last_deploy_slot: 1234567 })).toBe('Last deployed at slot 1,234,567');
    expect(deployText({ ...p, last_deploy_date: null, last_deploy_slot: null })).toBeNull();
  });
});

describe('what a chat follows with an entry', () => {
  it('names the programs, the stake pools and the multisigs, and leaves out what is 0', () => {
    expect(followText({ programs: 12, pools: 1, multisigs: 6 })).toBe('12 programs, 1 stake pool and 6 controlling multisigs');
    expect(followText({ programs: 1, pools: 2, multisigs: 1 })).toBe('1 program, 2 stake pools and 1 controlling multisig');
    expect(followText({ programs: 10, pools: 0, multisigs: 1 })).toBe('10 programs and 1 controlling multisig');
    expect(followText({ programs: 5, pools: 0, multisigs: 0 })).toBe('5 programs');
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
  const v4 = ATLAS.programs.find((p) => p.control.kind === 'squads_v4' && isMultisig(p.control) && p.control.voters === p.control.members && p.control.config_authority_kind === null)!;
  const ADDRESS = v4.id as Address;
  const report = (c: ProgramControl, deploySlot: number | undefined = v4.last_deploy_slot!): SolanaReport =>
    ({ address: ADDRESS, read: { slots: { min: 5n, max: 9n }, at: 1_000, rpcHost: null, jupiter: 'none' }, kind: 'program', control: c, deploySlot }) as SolanaReport;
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
    expect(c.facts.map((f) => f.label)).toEqual(['upgradeAuthority', 'atlasCheckDeploy', 'atlasApprovals', 'rowMembers', 'axisTimeLock', 'atlasCheckConfig']);
  });

  it('finds a new deploy, with the date of the one on the card and the slot of the one read', () => {
    const c = compareWithSnapshot(v4, report(authority(v4), 482_000_001));
    expect([c.result, differing(c)]).toEqual(['differs', ['atlasCheckDeploy']]);
    expect(c.facts.find((f) => f.state === 'differs')).toMatchObject({ before: deployText(v4)!.replace('Last deployed ', ''), now: 'slot 482,000,001' });
    // A loader that keeps no slot leaves nothing to compare; a slot that was not read is never "the same".
    const none = { ...v4, last_deploy_slot: null, last_deploy_date: null };
    expect(compareWithSnapshot(none, { ...report(authority(v4)), deploySlot: undefined } as SolanaReport).facts.map((f) => f.label)).not.toContain('atlasCheckDeploy');
    expect(compareWithSnapshot(v4, { ...report(authority(v4)), deploySlot: undefined } as SolanaReport).result).toBe('partial');
  });

  it('finds a config authority that was added, removed or replaced by one of another kind', () => {
    const config = (kind: Member['kind']) => ({ configAuthority: { address: ADDRESS, kind } });
    const added = compareWithSnapshot(v4, report(authority(v4, config('exposed'))));
    expect([added.result, differing(added)]).toEqual(['differs', ['atlasCheckConfig']]);
    expect(added.facts.at(-1)).toMatchObject({ before: t('atlasNoValue'), now: t('atlasConfigIsKey') });
    const governed = { ...v4, control: { ...v4.control, config_authority_kind: 'pda' as const } };
    expect(compareWithSnapshot(governed, report(authority(v4, config('pda')))).result).toBe('same');
    for (const change of [config('exposed'), config('burned'), { configAuthority: null }]) expect(differing(compareWithSnapshot(governed, report(authority(v4, change))))).toEqual(['atlasCheckConfig']);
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
      // A closed program has no deploy to compare either.
      expect([check.result, check.facts.map((f) => f.label)]).toEqual(['differs', c === 'closed' ? ['upgradeAuthority'] : ['upgradeAuthority', 'atlasCheckDeploy']]);
      expect(differing(check)).toEqual(['upgradeAuthority']);
    }
  });

  it('says partial, not same, when the multisig was not read', () => {
    const c = compareWithSnapshot(v4, report({ address: v4.authority as Address, kind: 'pda' }));
    expect(c.result).toBe('partial');
    expect(c.facts.filter((f) => f.state === 'not_read').map((f) => f.now)).toEqual(Array(4).fill(t('authNotRead')));
  });

  it('says not read when the program was not', () => {
    expect(compareWithSnapshot(v4, report(undefined))).toMatchObject({ result: 'not_read', facts: [] });
    expect(compareWithSnapshot(v4, { ...report(null), kind: 'nonexistent' } as never)).toMatchObject({ result: 'not_read' });
  });

  it('can compare every shared program: each is upgraded through a multisig with known counts, and its deploy slot is known', () => {
    for (const { program } of sharedPrograms()) {
      expect(isMultisig(PROGRAMS.get(program.id)!.control), program.label).toBe(true);
      expect(program.last_deploy_slot, program.label).not.toBeNull();
    }
  });

  describe('run from a card', () => {
    afterEach(() => vi.useRealTimers());

    it('reads the program of that card, and compares the read with it', async () => {
      for (const p of sharedPrograms().map((s) => s.program)) {
        const scan = vi.fn(async () => report(authority(p), p.last_deploy_slot!));
        const abort = new AbortController();
        expect(await checkProgram(p, scan, abort), p.label).toMatchObject({ result: 'same' });
        expect(scan.mock.calls).toEqual([[p.id, { signal: abort.signal }]]);
      }
      expect(await checkProgram(v4, async () => report(null), new AbortController())).toMatchObject({ result: 'differs' });
    });

    it('says that it failed when the read throws, never that the card still matches', async () => {
      const scan = async () => {
        throw new TypeError('network down');
      };
      expect(await checkProgram(v4, scan, new AbortController())).toBe('failed');
    });

    it('gives up after its time limit on a read that never answers, and cancels it', async () => {
      vi.useFakeTimers();
      const signals: AbortSignal[] = [];
      const scan = (_: string, { signal }: ScanOptions) => {
        signals.push(signal!);
        return new Promise<SolanaReport>(() => {});
      };
      let result: unknown = null;
      void checkProgram(v4, scan, new AbortController()).then((r) => (result = r));
      await vi.advanceTimersByTimeAsync(CHECK_MS - 1);
      expect([result, signals[0].aborted]).toEqual([null, false]);
      await vi.advanceTimersByTimeAsync(1);
      expect([result, signals[0].aborted]).toEqual(['failed', true]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
