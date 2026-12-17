import { ATLAS, GROUPS, PROGRAMS, protocolsOn, type Counts, type Group, type Program, type Protocol } from '../data/atlas';
import { t } from '../copy';
import { runnerOf, sharedPrograms } from './atlasFacts';

// What the Atlas map shows and where it stands, without markup: the names that fit a small box, the place in the URL, the
// lines between the boxes, and what changed on each program.

/** A program's label without the word "program": "Whirlpools concentrated-liquidity AMM". */
export const programName = (p: Pick<Program, 'label'>): string => p.label.replace(/ program\b/, '');

/** A protocol's name for a small box: a staked SOL goes by its token, "Helius Staked SOL (hSOL)" by "hSOL". */
export const shortName = (p: Pick<Protocol, 'name'>): string => p.name.match(/\(([^)]*SOL)\)$/)?.[1] ?? p.name;

export type Place = { protocol: Protocol; program: Program };

/** The program the map opens a protocol with: the first one that others use too, or its first. */
export function firstProgram(protocol: Protocol): Program {
  const ids = protocol.programs.map((x) => x.id);
  return PROGRAMS.get(ids.find((id) => protocolsOn(id).length > 1) ?? ids[0])!;
}

/** Where the map starts: at the program most protocols rely on, seen from the one that runs it. */
export function startPlace(): Place {
  const shared = sharedPrograms();
  const { program, protocols } = shared.find((s) => runnerOf(s.program.id)) ?? shared[0];
  return { protocol: runnerOf(program.id) ?? protocols[0].protocol, program };
}

/** The fragment of a place on the map: #map=sanctum.SP12tW… */
export const mapHash = (slug: string, program: string): string => `#map=${slug}.${program}`;

/** The place a fragment names; null when it names none. A protocol that does not list the program opens at its own first one. */
export function placeOf(hash: string): Place | null {
  const m = /^#map=([a-z0-9-]+)(?:\.([1-9A-HJ-NP-Za-km-z]{32,44}))?$/.exec(hash);
  const protocol = m && ATLAS.protocols.find((p) => p.slug === m[1]);
  if (!protocol) return null;
  return { protocol, program: protocol.programs.some((x) => x.id === m[2]) ? PROGRAMS.get(m[2])! : firstProgram(protocol) };
}

export type Box = { left: number; top: number; width: number; height: number };

/** The line from one box to the next, both measured from the map's corner. Side by side it leaves the right edge and
 *  arrives at the left one. Stacked, it runs from the bottom to the top, and to a `branch` box it goes down a rail on its
 *  left, so that no line crosses another box. */
export function wirePath(from: Box, to: Box, stacked: boolean, branch: boolean): string {
  const n = (v: number) => Math.round(v * 10) / 10;
  if (!stacked) {
    const [x, y, u, v] = [from.left + from.width, from.top + from.height / 2, to.left, to.top + to.height / 2].map(n);
    const mid = n((x + u) / 2);
    return `M${x} ${y} C${mid} ${y} ${mid} ${v} ${u} ${v}`;
  }
  const [x, y] = [from.left + from.width / 2, from.top + from.height].map(n);
  if (!branch) {
    const [u, v] = [to.left + to.width / 2, to.top].map(n);
    const mid = n((y + v) / 2);
    return `M${x} ${y} C${x} ${mid} ${u} ${mid} ${u} ${v}`;
  }
  const [left, v] = [to.left, to.top + to.height / 2].map(n);
  const rail = n(left - 25);
  return `M${x} ${y} v10 Q${x} ${y + 24} ${x - 14} ${y + 24} H${rail + 12} Q${rail} ${y + 24} ${rail} ${y + 36} V${v - 12} Q${rail} ${v} ${rail + 12} ${v} H${left}`;
}

export type ChangeKind = 'redeployed' | 'authority' | 'signers' | 'settings';

/** Whether a multisig's threshold, time lock or config authority changed, or its member counts without new signers. */
function settingsChanged({ before, ...now }: Group): boolean {
  if (!before) return false;
  const keys: (keyof Counts)[] = now.signers_changed ? ['threshold', 'time_lock_seconds', 'config_authority_kind'] : (Object.keys(before) as (keyof Counts)[]);
  return keys.some((key) => before[key] !== now[key]);
}

/** What changed on a program since the earlier read: itself redeployed, its authority, or the signers or the settings of
 *  its multisig. `groups` is for tests. */
export function changeKinds(p: Program, groups: ReadonlyMap<string, Group> = GROUPS): ChangeKind[] {
  const group = p.control.group ? groups.get(p.control.group) : undefined;
  return [
    ...(p.changes?.authority ? ['authority' as const] : []),
    ...(p.changes?.redeployed ? ['redeployed' as const] : []),
    ...(group?.signers_changed ? ['signers' as const] : []),
    ...(group && settingsChanged(group) ? ['settings' as const] : []),
  ];
}

/** The same in words. "Not determined" is never "no change". */
export function changeText(p: Program, groups: ReadonlyMap<string, Group> = GROUPS): string {
  if (!p.changes) return t('histNew');
  const group = p.control.group ? groups.get(p.control.group) : undefined;
  const words = changeKinds(p, groups).map((kind) => {
    if (kind === 'authority') return t('histDidAuthority');
    if (kind === 'redeployed') return t('histDidRedeploy');
    if (kind === 'settings') return t('histDidSettings');
    const { signers_added: added, signers_removed: removed } = group!;
    return added === null || removed === null ? t('histDidSignersSome') : t('histDidSigners', { added, removed });
  });
  if (group?.before && group.signers_changed === null) words.push(t('histUnknownSigners'));
  return words.join(' · ') || t('histNothing');
}
