// Turns an Atlas entry into the words a wallet or an explorer can show. The wording is that of qanary.xyz: facts about who
// can upgrade a program and how, with no verdict on top. No dependencies.
import { links, programOf, protocolsOf, type Atlas, type Control } from './atlas.ts';

/** What to show about one program. Every string is a whole sentence or a short value; none is empty. */
export type Facts = {
  id: string;
  label: string;
  /** Who can upgrade the program: the kind of controller, and how many must approve. */
  who: string;
  /** The time lock, or null when the kind has no approval step to wait after (one key, or nobody). */
  timeLock: string | null;
  /** Who can change the multisig itself without a vote of its members, or null when nobody can. */
  config: string | null;
  /** Set when the controller was inferred from past transactions and not confirmed by derivation. */
  inferred: string | null;
  /** The date of the last deploy, or null when it is not known. */
  deployed: string | null;
  /** What changed since the earlier read, or null when nothing did or the earlier read does not have the program. */
  changed: string | null;
  runBy: string[];
  usedBy: string[];
  /** The date of the read, to show with every fact. */
  readOn: string;
  /** The page on qanary.xyz to link to. */
  link: string;
};

/** A date as qanary.xyz writes it: 16 November 2026. */
export const dateText = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

/** A duration as qanary.xyz states a time lock: hours up to 48 h, at most two units, and the exact seconds when those
 *  two units leave a remainder. 86400 is "24 h", 183600 "2 d 3 h", 3661 "1 h 1 min (3,661 s)". */
export function durationText(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const units: [number, string][] = [[3600, 'h'], [60, 'min'], [1, 's']];
  if (total >= 48 * 3600) units.unshift([86400, 'd']);
  const lead = units.findIndex(([size]) => total >= size);
  if (lead === -1) return '0 s';
  const parts: string[] = [];
  let rest = total;
  for (const [size, name] of units.slice(lead, lead + 2)) {
    const n = Math.floor(rest / size);
    rest -= n * size;
    if (n > 0) parts.push(`${n} ${name}`);
  }
  const text = parts.join(' ');
  return rest > 0 ? `${text} (${total.toLocaleString('en-US')} s)` : text;
}

const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const MULTISIG_NAME = { squads_v4: 'Squads v4 multisig', squads_v3: 'Squads v3 multisig', coral: 'Coral multisig' } as const;

/** Who can upgrade the program. */
export function whoText(c: Control): string {
  switch (c.kind) {
    case 'squads_v4':
    case 'squads_v3':
    case 'coral': {
      const name = MULTISIG_NAME[c.kind];
      if (c.threshold === null || c.voters === null) return `${name}: approvals not determined`;
      const silent = c.members !== null ? c.members - c.voters : 0;
      const nonVoting = silent > 0 ? `; ${silent === 1 ? '1 member cannot' : `${silent} members cannot`} vote` : '';
      return `${name}: ${c.threshold} of ${c.voters} must approve${nonVoting}`;
    }
    case 'governance':
      return 'DAO (SPL Governance): a proposal must pass';
    case 'program':
      return c.controller_program
        ? `Another program (${short(c.controller_program)}) signs as the upgrade authority; approvals not determined`
        : 'Another program signs as the upgrade authority; approvals not determined';
    case 'key':
      return 'One Ed25519 key: this key signs alone';
    case 'none':
      return 'Nobody: no key can upgrade the code';
  }
}

/** How long an approved upgrade waits, or null for a key and for nobody. */
export function timeLockText(c: Control): string | null {
  switch (c.kind) {
    case 'squads_v4':
      if (c.time_lock_seconds === null) return 'Time lock not determined';
      return c.time_lock_seconds > 0 ? `${durationText(c.time_lock_seconds)} time lock` : 'No time lock';
    case 'squads_v3':
    case 'coral':
      return 'No time lock: this kind of multisig cannot hold one';
    case 'governance':
    case 'program':
      return 'Time lock not determined';
    case 'key':
    case 'none':
      return null;
  }
}

/** Who can change a Squads v4 multisig without a vote of its members, or null when nobody can. */
export function configText(c: Control): string | null {
  switch (c.config_authority_kind) {
    case 'single_key':
      return 'One more Ed25519 key, its config authority, can change the members, threshold and time lock without a vote of its members.';
    case 'pda':
      if (c.config_authority_control === 'governance') {
        return "A DAO (SPL Governance) is its config authority: a proposal that passes there can change the members, threshold and time lock, with no vote of the multisig's members.";
      }
      if (c.config_authority_control === 'multisig') {
        return "Another multisig is its config authority: an approved transaction there can change the members, threshold and time lock, with no vote of this multisig's members.";
      }
      return 'A program-derived address, its config authority, can change the members, threshold and time lock without a vote of its members. Who controls that address was not determined.';
    case 'burned':
      return 'No key can sign for its config authority, so its members, threshold and time lock cannot change.';
    case null:
      return null;
  }
}

/** The facts about one program, or null when the Atlas does not have it. Null is not a warning: the Atlas covers the
 *  programs of 50 protocols, not all of Solana. */
export function describeProgram(atlas: Atlas, id: string): Facts | null {
  const p = programOf(atlas, id);
  if (!p) return null;
  const c = p.control;
  const { runBy, usedBy } = protocolsOf(atlas, id);
  const since = dateText(atlas.before_read_at);
  let changed: string | null = null;
  if (p.changes?.authority) changed = `New upgrade authority since ${since}; it was ${p.changes.authority.before ?? 'none'}.`;
  else if (p.changes?.redeployed) changed = `Redeployed since ${since}.`;
  const home = runBy[0] ?? usedBy[0];
  return {
    id: p.id,
    label: p.label,
    who: whoText(c),
    timeLock: timeLockText(c),
    config: configText(c),
    inferred:
      c.evidence === 'inferred'
        ? 'Inferred, not confirmed: this controller signed for the upgrade authority in past transactions. Nothing read confirms that it controls the authority.'
        : null,
    deployed: p.last_deploy_date ? dateText(p.last_deploy_date) : null,
    changed,
    runBy: runBy.map((x) => x.name),
    usedBy: usedBy.map((x) => x.name),
    readOn: dateText(atlas.read_at),
    link: home ? links.protocol(home.slug) : links.scan(p.id),
  };
}

/** The lines a wallet can show before the user signs: one block for each program of the transaction that the Atlas has.
 *  Programs it does not have get no line, and no warning. */
export function walletNotice(atlas: Atlas, programIds: string[]): string[] {
  const lines: string[] = [];
  for (const id of new Set(programIds)) {
    const f = describeProgram(atlas, id);
    if (!f) continue;
    lines.push(`${f.label}`, `  Who can change it: ${f.who}.`);
    if (f.timeLock) lines.push(`  ${f.timeLock}.`);
    if (f.inferred) lines.push('  Controller inferred, not confirmed.');
    if (f.changed) lines.push(`  ${f.changed}`);
  }
  if (lines.length) lines.push(`Source: Qanary Atlas, read ${dateText(atlas.read_at)}. Not a rating or an audit.`);
  return lines;
}

/** Rows for a program page in an explorer, label and value, or null when the Atlas does not have the program. */
export function explorerRows(atlas: Atlas, id: string): [string, string][] | null {
  const p = programOf(atlas, id);
  const f = describeProgram(atlas, id);
  if (!p || !f) return null;
  const c = p.control;
  const rows: [string, string][] = [['Upgrade authority', p.authority ?? 'None: nobody can upgrade the program']];
  if (c.group) rows.push(['Controlled by', `${c.kind === 'governance' ? 'DAO (SPL Governance)' : MULTISIG_NAME[c.kind as keyof typeof MULTISIG_NAME]} ${c.group}`]);
  if (c.controller_program) rows.push(['Signed for by', c.controller_program]);
  rows.push(['Who can upgrade it', f.who]);
  if (f.timeLock) rows.push(['Time lock', f.timeLock]);
  if (c.kind === 'squads_v4') rows.push(['Config authority', f.config ?? 'None: only a vote of its members changes the multisig']);
  else if (f.config) rows.push(['Config authority', f.config]);
  if (f.inferred) rows.push(['Evidence', f.inferred]);
  rows.push(['Last deploy', f.deployed ?? 'Not known']);
  if (f.changed) rows.push(['Since the earlier read', f.changed]);
  if (f.runBy.length) rows.push(['Run by', f.runBy.join(', ')]);
  if (f.usedBy.length) rows.push(['Also relied on by', `${f.usedBy.length} protocol${f.usedBy.length === 1 ? '' : 's'}: ${f.usedBy.join(', ')}`]);
  rows.push(['Read', `${f.readOn}, slot ${atlas.slot.toLocaleString('en-US')}`], ['Source', f.link]);
  return rows;
}
