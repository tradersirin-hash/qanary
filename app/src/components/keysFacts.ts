import { t, type Key } from '../copy';
import { MULTISIGS, TRACKER, type State, type TrackedMultisig, type TrackedProgram } from '../data/keys';
import type { ControllerFacts } from '../lib/authority/index.mjs';
import { signerFingerprint } from '../lib/signerFingerprint';

// What the key tracker (/keys) derives from its data and from a read made now. No markup and no chain SDK here, so every rule
// is tested without a browser.

/** The two parts of the list: the DeFi programs of the Atlas, and the programs others build on. */
export type Part = 'all' | 'atlas' | 'other';

const STATE: Readonly<Record<State, Key>> = { post_quantum: 'keysStatePq', ed25519: 'keysStateEd', not_determined: 'migUnknown', no_key: 'migNoKey' };
export const stateText = ({ kind, state }: Pick<TrackedProgram, 'kind' | 'state'>): string => t(kind === 'key' && state === 'ed25519' ? 'keysStateEdOne' : STATE[state]);

/** Who can upgrade a program, in a few words. */
export function whoText({ kind, group }: Pick<TrackedProgram, 'kind' | 'group'>): string {
  const multisig = group ? MULTISIGS.get(group) : undefined;
  if (multisig) return t('keysWhoMultisig', { m: multisig.threshold, n: multisig.voters });
  return t(kind === 'key' ? 'keysWhoKey' : kind === 'governance' ? 'keysWhoDao' : kind === 'none' ? 'keysWhoNone' : 'keysWhoProgram');
}

export type Team = { name: string; protocol: string | null; programs: TrackedProgram[] };

const compare = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

/** The programs by the team that runs them, both by name. */
export const TEAMS: readonly Team[] = [...new Set(TRACKER.programs.map((p) => p.team))].sort(compare).map((name) => {
  const programs = TRACKER.programs.filter((p) => p.team === name).sort((a, b) => compare(a.label, b.label));
  return { name, protocol: programs.find((p) => p.protocol)?.protocol ?? null, programs };
});

/** The teams with the programs that belong to `part` and match `text`: the team's name, the program's name, or the whole
 *  address of the program or of what controls it. */
export function matchTeams(text: string, part: Part): Team[] {
  const query = text.trim();
  const words = query.toLowerCase();
  const matches = (p: TrackedProgram) =>
    (part === 'all' || p.atlas === (part === 'atlas')) &&
    (words === '' || p.team.toLowerCase().includes(words) || p.label.toLowerCase().includes(words) || [p.id, p.authority, p.group].includes(query));
  return TEAMS.map((team) => ({ ...team, programs: team.programs.filter(matches) })).filter((team) => team.programs.length > 0);
}

/** What a read made now found. `changed`: multisigs whose signers are not those of the table. */
export type LiveCount = { total: number; pq: number; undetermined: number; changed: number; slot: number; at: number };

/** Counts the multisigs with a post-quantum member as read now. Where the signers are those of the table, its answer holds.
 *  Where they changed, a multisig of Ed25519 keys only has none, and any other is not determined: this read does not look at
 *  what stands behind such an address. Null when a multisig is missing or is none any more, so that no count leaves one out. */
export async function liveCount(
  { slot, facts }: { slot: number; facts: ReadonlyMap<string, ControllerFacts | null> },
  at: number,
  multisigs: readonly TrackedMultisig[] = TRACKER.multisigs,
): Promise<LiveCount | null> {
  const count: LiveCount = { total: multisigs.length, pq: 0, undetermined: 0, changed: 0, slot, at };
  for (const m of multisigs) {
    const now = facts.get(m.address);
    if (!now || !('members' in now)) return null;
    const same = (await signerFingerprint(now.members.map((x) => x.address))) === m.signer_fingerprint;
    const answer = same ? m.post_quantum_member : now.members.every((x) => x.kind === 'single_key') ? 'no' : 'not_determined';
    if (!same) count.changed++;
    if (answer === 'yes') count.pq++;
    if (answer === 'not_determined') count.undetermined++;
  }
  return count;
}
