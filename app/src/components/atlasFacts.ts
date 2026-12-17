import { t, type Key } from '../copy';
import { ATLAS, GROUPS, PROGRAMS, protocolsOn, type Atlas, type ConfigKind, type Control, type Counts, type Group, type Program, type Protocol } from '../data/atlas';
import type { FollowCounts } from '../data/follow';
import { durationText, longDate, short } from '../lib/format';
import { signerFingerprint } from '../lib/signerFingerprint';
import type { Authority, MemberKind, ScanOptions, SolanaReport } from '../lib/solana';
import { controllerCounts, thresholdOf } from './verdict';

// What the Atlas page derives from its data: which programs several protocols rely on, how a protocol's programs group
// by who can upgrade them, what changed since the earlier read, and whether a read made now still agrees. No markup and
// no chain SDK here (solana.ts is imported for its types), so every rule is tested without a browser.

/** The date of the earlier read, as every sentence about a change states it. */
export const SINCE = longDate(ATLAS.before_read_at);
/** How many programs the earlier read has too: the others are new on the list and have nothing to compare. */
export const COMPARED = ATLAS.programs.filter((p) => p.changes).length;

/** Sorts by text whatever its case, then by the text itself, so the order is the same everywhere. */
const byName = <T>(name: (x: T) => string) => (a: T, b: T) => {
  const [x, y] = [name(a), name(b)];
  const [p, q] = [x.toLowerCase(), y.toLowerCase()];
  return p < q ? -1 : p > q ? 1 : x < y ? -1 : x > y ? 1 : 0;
};

/** A multisig, or an earlier state of one: a threshold, and who can vote. */
type Multisig = Counts & { threshold: number; voters: number; members: number };
export const isMultisig = <C extends Counts>(c: C): c is C & Multisig => c.threshold !== null && c.voters !== null && c.members !== null;

/** The protocol whose team runs a program; null when none of the listed ones does. */
export const runnerOf = (id: string): Protocol | null => ATLAS.protocols.find((p) => p.programs.some((x) => x.id === id && x.relation === 'own')) ?? null;

export type Shared = { program: Program; protocols: { protocol: Protocol; runs: boolean }[] };

/** The programs more than one protocol runs or uses: most protocols first, then by name. */
export function sharedPrograms(): Shared[] {
  return ATLAS.programs
    .map((program) => ({
      program,
      protocols: protocolsOn(program.id).map((protocol) => ({ protocol, runs: protocol.programs.some((x) => x.id === program.id && x.relation === 'own') })),
    }))
    .filter((s) => s.protocols.length > 1)
    .sort((a, b) => b.protocols.length - a.protocols.length || byName<Shared>((s) => s.program.label)(a, b));
}

/** The program a multisig is named by: of those it can upgrade, the one most protocols rely on, then by name. */
export function programBehind(group: Group): Program {
  return group.programs
    .map((id) => PROGRAMS.get(id)!)
    .sort((a, b) => protocolsOn(b.id).length - protocolsOn(a.id).length || byName<Program>((p) => p.label)(a, b))[0];
}

const TYPE: Readonly<Record<Control['kind'], Key>> = {
  squads_v4: 'squadsV4Title',
  squads_v3: 'squadsV3Title',
  coral: 'coralTitle',
  governance: 'atlasTypeDao',
  program: 'atlasTypeProgram',
  key: 'atlasTypeKey',
  none: 'atlasTypeNone',
};
/** What kind of controller it is, in words: "Squads v4 multisig". */
export const typeName = (c: Pick<Control, 'kind'>): string => t(TYPE[c.kind]);

/** Who has to approve an upgrade. Squads v4 counts the members who can vote, the other kinds all members. */
export function approvalText(c: Control): string {
  if (isMultisig(c)) return t('atlasApprove', { m: c.threshold, n: c.voters });
  if (c.kind === 'governance') return t('atlasApproveDao');
  if (c.kind === 'key') return t('atlasApproveKey');
  return t(c.kind === 'none' ? 'atlasApproveNone' : 'atlasApproveUnknown');
}

/** Whether an approved upgrade waits. Null where nobody can upgrade. "Not determined" is never "none". */
export function timeLockText(c: Control): string | null {
  if (c.kind === 'none') return null;
  if (c.kind === 'governance' || c.kind === 'program') return t('atlasLockUnknown');
  if (c.kind === 'squads_v3' || c.kind === 'coral') return t('atlasLockNoneType');
  return c.time_lock_seconds ? t('atlasLock', { duration: durationText(c.time_lock_seconds) }) : t('atlasLockNone');
}

const CONFIG: Readonly<Record<ConfigKind, Key>> = { single_key: 'atlasConfigKey', pda: 'atlasConfigPda', burned: 'atlasConfigBurned' };
/** For a program-derived config authority whose controller is known: who has to approve there. */
const CONFIG_CONTROL: Readonly<Record<NonNullable<Control['config_authority_control']>, Key>> = { governance: 'atlasConfigDao', multisig: 'atlasConfigMultisig' };

/** What else there is to know about who approves: members without a vote, and an address that can change the multisig
 *  without a vote of its members. */
export function approvalNotes(c: Control): string[] {
  const silent = isMultisig(c) ? c.members - c.voters : 0;
  return [
    ...(silent > 0 ? [silent === 1 ? t('atlasNonVotingOne') : t('atlasNonVoting', { n: silent })] : []),
    ...(c.config_authority_kind ? [t(c.config_authority_control ? CONFIG_CONTROL[c.config_authority_control] : CONFIG[c.config_authority_kind])] : []),
  ];
}

/** The account to open for a controller: the multisig or governance account, the inferred program, or the key. */
export const controllerAddress = (p: Program): string | null => p.control.group ?? p.control.controller_program ?? (p.control.kind === 'key' ? p.authority : null);

/** A program another multisig is named by, as a line on `group` names it: with the protocol that runs it when that is not
 *  the one behind `group` and the program's name does not tell ("Meteora's Alpha Vault program"). */
function otherProgram(program: Program, group: Group): string {
  const runner = runnerOf(program.id);
  const tells = !runner || runner === runnerOf(programBehind(group).id) || program.label.includes(runner.name);
  return tells ? t('atlasSharedProgram', { program: program.label }) : t('atlasSharedProgramOf', { protocol: runner.name, program: program.label });
}

/** "5 of its 10 signer keys also sit on the multisig behind …", one line per other multisig, most keys first. */
export const sharedKeyLines = (group: Group): string[] =>
  group.shared_keys.map((s) =>
    t(s.keys === 1 ? 'atlasKeyShared' : 'atlasKeysShared', { k: s.keys, n: group.members ?? 0, program: otherProgram(programBehind(GROUPS.get(s.group)!), group) }),
  );

/** Whether the signers changed since the earlier read; null for a controller without listed signers. */
export function signersText(g: Group): string | null {
  if (!isMultisig(g) || !g.before) return null;
  if (g.signers_changed === null) return t('atlasSignersUnknown', { since: SINCE });
  if (!g.signers_changed) return t('atlasSignersSame', { since: SINCE });
  if (g.signers_added === null || g.signers_removed === null) return t('atlasSignersChanged', { since: SINCE });
  return t('atlasSignersChangedBy', { since: SINCE, added: g.signers_added, removed: g.signers_removed });
}

const slotText = (slot: number): string => slot.toLocaleString('en-US');

/** When the program was last deployed; null when its loader keeps no slot. */
export function deployText(p: Program): string | null {
  if (p.last_deploy_date) return t('atlasDeployed', { date: longDate(p.last_deploy_date) });
  return p.last_deploy_slot === null ? null : t('atlasDeployedSlot', { slot: slotText(p.last_deploy_slot) });
}

export type ControlBlock = { control: Control; address: string | null; group: Group | null; programs: { program: Program; runs: boolean }[] };

/** A protocol's programs under the controller that can upgrade them, in the order of the data (its own first). */
export function controlBlocks(protocol: Protocol): ControlBlock[] {
  const blocks = new Map<string, ControlBlock>();
  for (const { id, relation } of protocol.programs) {
    const program = PROGRAMS.get(id)!;
    const address = controllerAddress(program);
    const key = `${program.control.kind} ${address}`;
    const block = blocks.get(key) ?? { control: program.control, address, group: program.control.group ? GROUPS.get(program.control.group)! : null, programs: [] };
    block.programs.push({ program, runs: relation === 'own' });
    blocks.set(key, block);
  }
  return [...blocks.values()];
}

/** What a chat follows with an entry: "12 programs, 1 stake pool and 6 controlling multisigs". A part that is 0 is left out. */
export function followText({ programs, pools, multisigs }: FollowCounts): string {
  const part = (n: number, one: Key, many: Key) => (n === 0 ? [] : [n === 1 ? t(one) : t(many, { n })]);
  // British English has no comma before the "and" of a list.
  return new Intl.ListFormat('en-GB').format([
    ...part(programs, 'atlasProgram', 'atlasPrograms'),
    ...part(pools, 'atlasFollowPool', 'atlasFollowPools'),
    ...part(multisigs, 'atlasFollowMultisig', 'atlasFollowMultisigs'),
  ]);
}

/** How many characters of an address a filter text needs before it is looked up as the start of one. */
const ADDRESS_START = 4;

/** The protocols a filter text keeps. Whatever its case: part of the protocol's name, of a label of its programs, or of the
 *  note on it. In its exact case: the start of the address of one of its programs, or of the one the note is about. */
export function matchProtocols(text: string): Protocol[] {
  const q = text.trim();
  const words = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const address = (id: string) => q.length >= ADDRESS_START && id.startsWith(q);
  return ATLAS.protocols.filter(
    ({ name, programs, note }) =>
      words(name) || programs.some((x) => words(PROGRAMS.get(x.id)!.label) || address(x.id)) || (note !== null && (words(note.text) || (note.program !== null && address(note.program)))),
  );
}

/** The URL's fragment after a visitor opens or closes a protocol's entry: the entry opened last. Closing that entry takes
 *  it out again. */
export function entryHash(hash: string, slug: string, open: boolean): string {
  if (open) return `#${slug}`;
  return hash === `#${slug}` ? '' : hash;
}

export type Change = { program: Program; protocol: Protocol | null } & ({ kind: 'authority'; before: string | null; control: Control } | { kind: 'signers'; group: Group; before: Counts });

/** One entry per program with a new upgrade authority and per multisig with changed signers, threshold or time lock,
 *  by protocol name; a program none of the protocols runs goes by its own name. */
export function changes(atlas: Pick<Atlas, 'programs' | 'groups'> = ATLAS): Change[] {
  const differs = (a: Counts, b: Counts) => (Object.keys(b) as (keyof Counts)[]).some((k) => a[k] !== b[k]);
  const list: Change[] = [
    ...atlas.programs.flatMap((program): Change[] => {
      const a = program.changes?.authority;
      return a ? [{ program, protocol: runnerOf(program.id), kind: 'authority', before: a.before, control: a.control }] : [];
    }),
    ...atlas.groups.flatMap((group): Change[] => {
      if (!group.before || (!group.signers_changed && !differs(group, group.before))) return [];
      const program = programBehind(group);
      return [{ program, protocol: runnerOf(program.id), kind: 'signers', group, before: group.before }];
    }),
  ];
  return list.sort(byName((c) => c.protocol?.name ?? c.program.label));
}

const of = (m: number, n: number) => t('censusOf', { n: m, total: n });
const lockValue = (seconds: number | null) => (seconds ? durationText(seconds) : t('atlasNoValue'));

/** What changed on a multisig since the earlier read, in sentences. The approvals are always stated. */
export function changeLines({ group: g, before: b }: { group: Counts & Pick<Group, 'signers_changed' | 'signers_added' | 'signers_removed'>; before: Counts }): string[] {
  const lines: string[] = [];
  if (g.signers_changed) {
    const known = g.signers_added !== null && g.signers_removed !== null;
    lines.push(known ? t('atlasChangeSigners', { added: g.signers_added!, removed: g.signers_removed! }) : t('atlasChangeSignersSome'));
  }
  if (!isMultisig(g) || !isMultisig(b)) return lines;
  if (b.members !== g.members) lines.push(t('atlasChangeMembers', { before: b.members, now: g.members }));
  const [was, now] = [of(b.threshold, b.voters), of(g.threshold, g.voters)];
  lines.push(was === now ? t('atlasChangeApprovalsSame', { now }) : t('atlasChangeApprovals', { before: was, now }));
  if (b.time_lock_seconds !== g.time_lock_seconds) lines.push(t('atlasChangeLock', { before: lockValue(b.time_lock_seconds), now: lockValue(g.time_lock_seconds) }));
  if (b.config_authority_kind !== g.config_authority_kind) lines.push(t('atlasChangeConfig'));
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------
// "Check on chain now"

/** not_compared: the card has nothing to compare with, and `now` says why. */
export type Fact = { label: Key; state: 'same' | 'differs' | 'not_read' | 'not_compared'; before: string; now: string };
/** same: every fact compared agrees. differs: at least one does not. partial: none differs and at least one was not read.
 *  not_read: the program itself was not read. */
export type Check = { result: 'same' | 'differs' | 'partial' | 'not_read'; facts: Fact[]; slot: bigint; at: number };

const CONFIG_IS: Readonly<Record<ConfigKind, Key>> = { single_key: 'atlasConfigIsKey', pda: 'atlasConfigIsPda', burned: 'atlasConfigIsBurned' };
const configValue = (kind: ConfigKind | null) => t(kind ? CONFIG_IS[kind] : 'atlasNoValue');
/** Scan's word for a key's kind as the data has it. */
const configKind = (kind: MemberKind): ConfigKind => (kind === 'exposed' ? 'single_key' : kind);

/** The last deploy: the snapshot's date, or its slot without one, beside the slot read now. */
function deployFact(p: Program, now: number | undefined): Fact[] {
  const { last_deploy_slot: slot, last_deploy_date: date } = p;
  if (slot === null && now === undefined) return [];
  const before = date ? longDate(date) : slot === null ? t('atlasNoValue') : t('atlasCheckSlot', { slot: slotText(slot) });
  const state = now === undefined ? 'not_read' : now === slot ? 'same' : 'differs';
  return [{ label: 'atlasCheckDeploy', state, before, now: now === undefined ? t('authNotRead') : state === 'same' ? before : t('atlasCheckSlot', { slot: slotText(now) }) }];
}

/** Whether the signers are still the ones on the card. `members`: those read now, null when they were not. The snapshot names
 *  no signer, so the fingerprints of the two sets are compared. They differ when one signer replaced another, which changes
 *  no count, and they do not when only the order or a permission changed. */
async function signersFact(group: Group, members: readonly { address: string }[] | null): Promise<Fact> {
  const fact = { label: 'atlasStatKeys', before: t('atlasCheckKeysOther', { n: group.members! }) } as const;
  if (!members) return { ...fact, state: 'not_read', now: t('authNotRead') };
  const keys = members.map((m) => m.address);
  const n = new Set(keys).size;
  if ((await signerFingerprint(keys)) !== group.signer_fingerprint) return { ...fact, state: 'differs', now: String(n) };
  return { ...fact, state: 'same', now: n === 1 ? t('atlasCheckKeySame') : t('atlasCheckKeysSame', { n }) };
}

/** Compares a Scan read of a program with its snapshot: the upgrade authority, the slot of the last deploy and, behind a
 *  multisig, the approvals, the number of members, the set of signer keys, the time lock and the kind of config authority.
 *  `group`: the multisig or governance account on the card. */
export async function compareWithSnapshot(p: Program, group: Group | null, report: SolanaReport): Promise<Check> {
  const read = { slot: report.read.slots.max, at: report.read.at };
  const control = report.kind === 'program' ? report.control : undefined;
  if (control === undefined || control === 'builtin') return { result: 'not_read', facts: [], ...read };
  const now: Authority | 'closed' = control;
  const address = now === null || now === 'closed' ? null : (now.address as string);
  const facts: Fact[] = [
    {
      label: 'upgradeAuthority',
      state: now !== 'closed' && address === p.authority ? 'same' : 'differs',
      before: p.authority ? short(p.authority) : t('atlasNoValue'),
      now: now === 'closed' ? t('vClosed') : address ? short(address) : t('atlasNoValue'),
    },
  ];
  // A closed program has no deploy left to compare.
  if (now !== 'closed') facts.push(...deployFact(p, report.kind === 'program' ? report.deploySlot : undefined));
  // Without an upgrade authority, or with a plain key or a DAO as the new one, there is no multisig left to compare. Behind a
  // program-derived address whose controller was not identified there can be one: it was not read.
  const authority = now === 'closed' ? null : now;
  const c = thresholdOf(authority?.controller);
  if (isMultisig(p.control) && (c || (authority?.kind === 'pda' && !authority.controller))) {
    const fact = (label: Key, before: string, value: string | null): Fact => ({ label, state: value === null ? 'not_read' : value === before ? 'same' : 'differs', before, now: value ?? t('authNotRead') });
    const counts = c && controllerCounts(c);
    facts.push(
      fact('atlasApprovals', of(p.control.threshold, p.control.voters), counts && of(counts.m, counts.n)),
      fact('rowMembers', String(p.control.members), c && String(c.members.length)),
      await signersFact(group!, c && c.members),
      fact('axisTimeLock', lockValue(p.control.time_lock_seconds), c && lockValue(c.timeLockSeconds)),
      fact('atlasCheckConfig', configValue(p.control.config_authority_kind), c && configValue(c.configAuthority && configKind(c.configAuthority.kind))),
    );
  }
  // A DAO, another program, a lone key or nobody: the card has no members whose keys could be compared.
  if (!isMultisig(p.control)) facts.push({ label: 'atlasStatKeys', state: 'not_compared', before: t('atlasNoValue'), now: t('atlasCheckKeysNone') });
  const has = (state: Fact['state']) => facts.some((f) => f.state === state);
  return { result: has('differs') ? 'differs' : has('not_read') ? 'partial' : 'same', facts, ...read };
}

/** How long a check may take. Scan's controller lookup has a limit of its own; the account reads before it have none. */
export const CHECK_MS = 20_000;

/** Reads a program with Scan's read and compares it with its snapshot. 'failed' when the read fails, when `abort` aborts,
 *  or when the read takes longer than CHECK_MS, which cancels it. */
export async function checkProgram(
  program: Program,
  group: Group | null,
  scan: (address: string, options: ScanOptions) => Promise<SolanaReport>,
  abort: AbortController,
): Promise<Check | 'failed'> {
  const timer = setTimeout(() => abort.abort(), CHECK_MS);
  try {
    // Loading the chain SDK is part of the read and heeds no signal, so the abort ends the wait itself.
    const stopped = new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(abort.signal.reason)));
    return await compareWithSnapshot(program, group, await Promise.race([scan(program.id, { signal: abort.signal }), stopped]));
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}
