// Every text Watch sends, in Telegram's HTML parse mode. Rules:
// - dynamic text is escaped and addresses go in <code>; tags open and close on the same line, so a digest can be
//   split at any line break;
// - every fact line ends with its evidence level; nothing rates what it describes (scripts/check-text.mjs). The line
//   of a program alert that counts protocols of the census list comes from a dated file and has no level; it says so;
// - every alert ends with the slot it was read at and the Scan link; canary messages end with the bounty page and
//   the devnet explorer instead (Scan reads mainnet only).
// Renderers take plain data (the shapes are documented at each one) and do no RPC and no curve checks of their
// own beyond the key kinds of added multisig members, so they cost the tick almost no CPU.

import { coralFacts, EVIDENCE_TEXT, KIND_NOT_CHECKED, keyFacts, squadsFacts, squadsV3Facts } from '../../app/src/lib/authority/evidence.mjs';
import { keyKind } from '../../app/src/lib/authority/keys.mjs';
import { permissionNames } from '../../app/src/lib/authority/squads.mjs';
import { PROTOCOL_USE } from './protocolUse.mjs';
import { escapeHtml } from './telegram.mjs';

/** Telegram's limit for one message's text. */
export const MAX_MESSAGE = 4096;

export const LINKS = Object.freeze({
  scanBase: 'https://qanary.xyz/#a=',
  bountyPage: 'https://qanary.xyz/bounty',
  explorer: 'https://explorer.solana.com',
});

/** The canary's accounts: the same addresses on every cluster. */
export const CANARY = Object.freeze({
  account: 'DDNM18i4XcRS2n2Uwh8BaYQcJhJZBz4hRjK4pyZbbq1Q',
  honeypot: '4H3XvrAPRRJuSaTZJt3XSRpEVPCPKJjWy69jDkx1VNwZ',
  program: 'HhrtGaEUk6Tar4cdCHkgTZj7jY5YXha4wjfdm8EteXRV',
});

const ADDRESS_IN_TEXT = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g;

const code = (s) => `<code>${escapeHtml(s)}</code>`;
/** Escaped prose in which every address is set in <code>. */
const factText = (s) => escapeHtml(s).replace(ADDRESS_IN_TEXT, (a) => `<code>${a}</code>`);
const level = (name) => `(${EVIDENCE_TEXT[name]})`;
const VERIFIED = level('verified');
const linksOf = (links) => ({ ...LINKS, ...(links ?? {}) });
const num = (v) => (typeof v === 'bigint' ? v.toString() : String(v));

/** Lamports as SOL with up to 9 decimals and no trailing zeros ("1.5", "0.000005", "2"). */
export function formatSol(lamports) {
  const n = BigInt(lamports);
  const abs = n < 0n ? -n : n;
  const frac = (abs % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '');
  return `${n < 0n ? '-' : ''}${abs / 1000000000n}${frac ? `.${frac}` : ''}`;
}

const scanLine = (address, links) => `Scan: ${escapeHtml(linksOf(links).scanBase)}${escapeHtml(address)}`;
const readLine = (slot) => `Read at slot ${num(slot)} (finalized).`;
const LATENCY = 'Watch reads finalized state about once a minute and reports changes after they execute.';

// ---------------------------------------------------------------------------------------------------------------
// Authorities
//
// An authority as resolve.mjs and detectors.mjs describe it: { address, kind, controller? }
// - address: base58, or null for no authority;
// - kind: what keyFacts takes: 'single_key' | 'pda' | 'burned', KIND_NOT_CHECKED (past the curve budget), or
//   splMultisigSummary(...) for an SPL Token multisig (keyKind(address) is used when it is left out);
// - controller, for a program-derived address only (detectors.multisigController; the summary is optional, and
//   followed: false when no chat watches the multisig):
//   { type: 'squads_v4_vault', vault_index, multisig, followed?, ...summarizeSquadsV4(d) },
//   { type: 'squads_v3_authority', authority_index, multisig, followed?, ...summarizeSquadsV3(d) } (authority 0 is
//   the multisig's own address), { type: 'coral_signer', multisig, followed?, ...summarizeCoral(d) },
//   { type: 'stake_pool_default', pool } (the default stake deposit authority of that pool; /watch alone checks for
//   it), { type: 'pq_account', program } (an account of a post-quantum account program Qanary has reviewed: pq.mjs), or
//   { type: 'not_identified' }. An added multisig member off the curve has the same controller; its not_identified one
//   also has owner, the program that owns the account (null without one).

const authorityKind = (a) => a.kind ?? keyKind(a.address);
const authorityText = (a) => (a?.address ? `${code(a.address)}, ${factText(keyFacts(authorityKind(a)))}` : 'no authority');
const NOT_IDENTIFIED_HINT = 'If you know the multisig (Squads v4, Squads v3 or Coral), send /watch &lt;multisig&gt;.';
const notFollowedLine = (multisig, what) => `Watch does not follow ${code(multisig)} now. To hear about its ${what}, send /watch ${code(multisig)}.`;

function vaultLines(c, prefix) {
  const lines = [`${prefix}Squads v4 vault ${c.vault_index} of ${code(c.multisig)} (${EVIDENCE_TEXT.verified}: derived from ${code(c.multisig)})`];
  if (Number.isInteger(c.threshold)) lines.push(`${code(c.multisig)}: ${factText(squadsFacts(c))} ${VERIFIED}`);
  if (c.followed === false) lines.push(notFollowedLine(c.multisig, 'members, threshold and time lock'));
  return lines;
}

function v3AuthorityLines(c, prefix) {
  const lines = [
    c.authority_index === 0
      ? `${prefix}Squads v3 multisig ${code(c.multisig)} itself, which signs as its authority 0 ${VERIFIED}`
      : `${prefix}Squads v3 authority ${c.authority_index} of ${code(c.multisig)} (${EVIDENCE_TEXT.verified}: derived from ${code(c.multisig)})`,
  ];
  if (Number.isInteger(c.threshold)) lines.push(`${code(c.multisig)}: ${factText(squadsV3Facts(c))} ${VERIFIED}`);
  if (c.followed === false) lines.push(notFollowedLine(c.multisig, 'members and threshold'));
  return lines;
}

function coralSignerLines(c, prefix) {
  const lines = [`${prefix}the signer of Coral multisig ${code(c.multisig)} (${EVIDENCE_TEXT.verified}: derived from ${code(c.multisig)} and its stored nonce)`];
  if (Number.isInteger(c.threshold)) lines.push(`${code(c.multisig)}: ${factText(coralFacts(c))} ${VERIFIED}`);
  if (c.followed === false) lines.push(notFollowedLine(c.multisig, 'owners and threshold'));
  return lines;
}

const pqAccountText = (c) => `a post-quantum key, held by an account of ${code(c.program)}`;

/** Controller lines for an authority (none for a plain key, an SPL Token multisig or no authority). */
function controllerLines(a, { of = null } = {}) {
  const c = a?.controller;
  if (!a?.address || !c) return [];
  const prefix = of ? `Controller of ${code(of)}: ` : 'Controller: ';
  if (c.type === 'squads_v4_vault') return vaultLines(c, prefix);
  if (c.type === 'squads_v3_authority') return v3AuthorityLines(c, prefix);
  if (c.type === 'coral_signer') return coralSignerLines(c, prefix);
  if (c.type === 'stake_pool_default') return [`${prefix}the stake pool program, which derives this address from the pool as its default stake deposit authority (${EVIDENCE_TEXT.verified}: derived from ${code(c.pool)})`];
  if (c.type === 'pq_account') return [`${prefix}${pqAccountText(c)} ${VERIFIED}`];
  return [`${prefix}${EVIDENCE_TEXT.not_identified}. ${NOT_IDENTIFIED_HINT}`];
}

/** Per authority role: its name, how "none" reads after a removal, and what having none means. */
const ROLE = Object.freeze({
  upgrade: { name: 'Upgrade authority', none: 'no authority', means: 'the program can no longer be upgraded' },
  mint: { name: 'Mint authority', none: 'no mint authority', means: 'no more tokens can be minted' },
  freeze: { name: 'Freeze authority', none: 'no freeze authority', means: 'no token account of this mint can be frozen or thawed' },
});

/** The authorities of a stake pool that Watch follows, as alerts, replies and /list name them, by field
 *  (detectors.POOL_ROLES). "Stake deposit authority" is always written in full: a pool also has a SOL deposit and a SOL
 *  withdraw authority, which Watch does not follow. A pool never lacks one of the three, so there is no "none" text. */
const POOL_AUTHORITY = Object.freeze({ manager: 'Manager', staker: 'Staker', stakeDepositAuthority: 'Stake deposit authority' });
const POOL_NOT_FOLLOWED = 'Watch does not follow the SOL deposit authority, the SOL withdraw authority, the manager fee account, the fees, the balances or the validators of a pool.';

// ---------------------------------------------------------------------------------------------------------------
// Alerts
//
// Every event: { type, subject, slot } where subject is the watched address the event is about and slot the
// finalized context slot of the read. Further fields by type:
// - program_redeployed: { loader: 'upgradeable' | 'loader_v4', deploySlot: [before, after], size?: [before, after]
//   (only when it changed), authority?: Authority (left out when the authority changed in the same read) }
// - program_resized: { loader, size: [before, after], deploySlot } (the size changed, the deploy slot did not)
// - upgrade_ | mint_ | freeze_authority_changed: { before: Authority & { slot }, after: Authority }
// - upgrade_ | mint_ | freeze_authority_removed: { before: Authority & { slot } }
// - mint_recreated: { tokenProgram: 'token' | 'token_2022', mintAuthority: Authority | null, freezeAuthority:
//   Authority | null } and either closedSlot (Watch reported the mint closed at that slot) or why: 'token_program'
//   (with tokenPrograms: [b, a]) | 'decimals' (with decimals: [b, a]) | 'authority_appeared', with before:
//   { mintAuthority, freezeAuthority, slot } (addresses or null): a close and a new initialization between two reads
// - program_recreated: { closedSlot, loader: 'loader_v4', deploySlot, status, authority: Authority | null }
// - program_closed: { programData } (null or left out for a loader-v4 program, which has none);
//   program_moved_to_loader_v4: { programData, authority?, status? }
// - program_status_changed: { status: [before, after] } (loader v4: retracted, deployed, finalized)
// - mint_closed, squads_closed, squads_v3_closed, coral_closed, wallet_closed: nothing more
// - squads_changed: any of { threshold: [b, a], members: [b, a] (counts), timeLock: [b, a], added: [{ key, mask,
//   kind? }], removed: [{ key }], permissions: [{ key, before, after }] (masks), configAuthority: [b, a],
//   rentCollector: [b, a] (addresses or null) }
// - squads_v3_changed: any of { threshold: [b, a], members: [b, a] (counts), added: [{ key, kind? }], removed:
//   [{ key }], authorityIndex: [b, a], externalExecute: [b, a] (booleans), changeIndex: [b, a] (ms_change_index) }
// - coral_changed: any of { threshold: [b, a], members: [b, a] (counts), added: [{ key, kind? }], removed:
//   [{ key }], ownerSetSeqno: [b, a] }
// - stake_pool_changed: any of manager, staker and stakeDepositAuthority, each { before: Authority & { slot }, after:
//   Authority }; stake_pool_closed: nothing more
// - wallet_created: { owner, space, executable }; wallet_owner_changed: { owner: [b, a] };
//   wallet_changed: { space?: [b, a], executable?: [b, a] }
// - canary_*: see canaryLines below.

export const TITLES = Object.freeze({
  program_redeployed: 'Program redeployed',
  program_resized: 'Program resized',
  upgrade_authority_changed: 'Upgrade authority changed',
  upgrade_authority_removed: 'Upgrade authority removed',
  mint_authority_changed: 'Mint authority changed',
  mint_authority_removed: 'Mint authority removed',
  freeze_authority_changed: 'Freeze authority changed',
  freeze_authority_removed: 'Freeze authority removed',
  program_closed: 'Program closed',
  program_moved_to_loader_v4: 'Program moved to loader v4',
  program_status_changed: 'Program status changed',
  mint_closed: 'Mint account closed',
  mint_recreated: 'Mint account re-created',
  program_recreated: 'Program re-created',
  squads_changed: 'Squads multisig changed',
  squads_closed: 'Squads multisig closed',
  squads_v3_changed: 'Squads v3 multisig changed',
  squads_v3_closed: 'Squads v3 multisig closed',
  coral_changed: 'Coral multisig changed',
  coral_closed: 'Coral multisig closed',
  stake_pool_changed: 'Stake pool authorities changed',
  stake_pool_closed: 'Stake pool closed',
  wallet_created: 'Account created',
  wallet_closed: 'Account closed',
  wallet_owner_changed: 'Account owner changed',
  wallet_changed: 'Account changed',
});

const SUBJECT_LABEL = Object.freeze({ program: 'Program', mint: 'Mint', squads: 'Multisig', pool: 'Stake pool', wallet: 'Account' });
/** The first word of an event type → the kind of subject it is about ("upgrade" and "program": a program). */
const GROUP_OF = Object.freeze({ mint: 'mint', freeze: 'mint', squads: 'squads', coral: 'squads', stake: 'pool', wallet: 'wallet' });
const subjectGroup = (type) => GROUP_OF[type.split('_')[0]] ?? 'program';
const roleOf = (type) => (type.startsWith('mint_') ? 'mint' : type.startsWith('freeze_') ? 'freeze' : 'upgrade');
const TWO_READS = `(${EVIDENCE_TEXT.verified}: 2 consecutive reads)`;
const TOKEN_PROGRAM_NAME = Object.freeze({ token: 'Token', token_2022: 'Token-2022' });
const tokenName = (p) => TOKEN_PROGRAM_NAME[p] ?? 'Token';

/** "Mint authority: <code>B</code>, one Ed25519 key (verified on-chain)" and its controller lines, or the role's
 *  "none" line. `of` names the address in the controller line, as alerts do. */
function roleLines(role, auth, { of = false } = {}) {
  if (!auth?.address) return [`${ROLE[role].name}: none; ${ROLE[role].means} ${VERIFIED}`];
  return [`${ROLE[role].name}: ${authorityText(auth)} ${VERIFIED}`, ...controllerLines(auth, of ? { of: auth.address } : {})];
}

/** Why a mint read twice can only have been closed and initialized again (detectors.mjs). */
function reinitText(e) {
  switch (e.why) {
    case 'token_program':
      return `its token program changed, ${tokenName(e.tokenPrograms?.[0])} → ${tokenName(e.tokenPrograms?.[1])}`;
    case 'decimals':
      return `its decimals changed, ${arrow(e.decimals ?? ['?', '?'])}`;
    default:
      return 'an authority appeared where there was none, which no instruction but a new initialization can do';
  }
}

const closedLine = (slot) => `Closed: no account${slot !== null && slot !== undefined ? ` at slot ${num(slot)}` : ''} ${TWO_READS}`;
const arrow = (pair, show = num) => `${show(pair[0])} → ${show(pair[1])}`;

const MEMBER_KIND = Object.freeze({ single_key: 'one Ed25519 key', pda: 'a program-derived address', burned: 'a small-order address', [KIND_NOT_CHECKED]: 'key kind not checked' });
/** What signs for an added multisig member, as the "Added" line says it. */
function memberText(a) {
  const c = a.controller;
  switch (c?.type) {
    case 'squads_v4_vault':
      return `Squads v4 vault ${c.vault_index} of ${code(c.multisig)}, so the members of that multisig sign for it`;
    case 'squads_v3_authority':
      return `Squads v3 authority ${c.authority_index} of ${code(c.multisig)}, so the members of that multisig sign for it`;
    case 'coral_signer':
      return `the signer of Coral multisig ${code(c.multisig)}, so the owners of that multisig sign for it`;
    case 'pq_account':
      return pqAccountText(c);
    default:
      return MEMBER_KIND[a.kind ?? keyKind(a.key)];
  }
}
/** One line for the added members that no Ed25519 key signs for and that Watch cannot name, or none. */
function unnamedLines(e) {
  const unnamed = (e.added ?? []).filter((a) => a.controller?.type === 'not_identified').map((a) => code(a.key));
  if (!unnamed.length) return [];
  const one = unnamed.length === 1;
  return [`What signs for ${unnamed.join(', ')} is ${EVIDENCE_TEXT.not_identified}. No Ed25519 key signs for ${one ? 'it' : 'them'} directly: ${one ? 'it' : 'each one'} can be the vault of a multisig Watch does not know, or an account with a key of another kind.`];
}
const permissionsText = (mask) => {
  const names = permissionNames(mask);
  return names.length ? `can ${names.join(', ')}` : 'no permissions';
};
const permissionList = (mask) => {
  const names = permissionNames(mask);
  return names.length ? names.join(', ') : 'none';
};
const orNone = (a) => (a ? code(a) : 'none');

function squadsLines(e) {
  const lines = [];
  const t = e.threshold ?? [];
  const m = e.members ?? [];
  if (t.length === 2 && m.length === 2 && (t[0] !== t[1] || m[0] !== m[1])) lines.push(`Threshold: ${t[0]} of ${m[0]} → ${t[1]} of ${m[1]} ${VERIFIED}`);
  if (e.timeLock && e.timeLock[0] !== e.timeLock[1]) lines.push(`Time lock: ${e.timeLock[0]} s → ${e.timeLock[1]} s ${VERIFIED}`);
  for (const a of e.added ?? []) lines.push(`Added: ${code(a.key)}, ${memberText(a)}; ${permissionsText(a.mask)} ${VERIFIED}`);
  lines.push(...unnamedLines(e));
  for (const r of e.removed ?? []) lines.push(`Removed: ${code(r.key)} ${VERIFIED}`);
  for (const p of e.permissions ?? []) lines.push(`Permissions of ${code(p.key)}: ${permissionList(p.before)} → ${permissionList(p.after)} ${VERIFIED}`);
  if (e.configAuthority && e.configAuthority[0] !== e.configAuthority[1]) {
    const [b, a] = e.configAuthority;
    lines.push(
      a
        ? `Config authority: ${orNone(b)} → ${code(a)}, which can change members, threshold and time lock without a member vote ${VERIFIED}`
        : `Config authority: ${code(b)} → none; config changes now need a member vote ${VERIFIED}`,
    );
  }
  if (e.rentCollector && e.rentCollector[0] !== e.rentCollector[1]) lines.push(`Rent collector: ${orNone(e.rentCollector[0])} → ${orNone(e.rentCollector[1])} ${VERIFIED}`);
  return lines;
}

/** "Threshold: 4 of 6 → 3 of 6; it went down, from 4 approvals to 3" for a Squads v3 or Coral multisig: the
 *  direction is stated whenever the threshold moved; a change of the member count alone gets the plain arrow. */
function thresholdLines(e) {
  const t = e.threshold ?? [];
  const m = e.members ?? [];
  if (t.length !== 2 || m.length !== 2 || (t[0] === t[1] && m[0] === m[1])) return [];
  const approvals = `from ${t[0]} ${t[0] === 1 ? 'approval' : 'approvals'} to ${t[1]}`;
  const moved = t[1] < t[0] ? `; it went down, ${approvals}` : t[1] > t[0] ? `; it went up, ${approvals}` : '';
  return [`Threshold: ${t[0]} of ${m[0]} → ${t[1]} of ${m[1]}${moved} ${VERIFIED}`];
}

/** Added and removed keys of a multisig without permission masks, as squadsLines words them; `noun` is '' or
 *  ' owner' (Coral's word for a member). */
function keyLines(e, noun) {
  return [
    ...(e.added ?? []).map((a) => `Added${noun}: ${code(a.key)}, ${memberText(a)} ${VERIFIED}`),
    ...unnamedLines(e),
    ...(e.removed ?? []).map((r) => `Removed${noun}: ${code(r.key)} ${VERIFIED}`),
  ];
}

const allowed = (x) => (x ? 'allowed' : 'not allowed');

function squadsV3Lines(e) {
  const lines = [...thresholdLines(e), ...keyLines(e, '')];
  if (e.authorityIndex && e.authorityIndex[0] !== e.authorityIndex[1]) lines.push(`Authority counter (authority_index, which add_authority raises): ${arrow(e.authorityIndex)} ${VERIFIED}`);
  if (e.externalExecute && e.externalExecute[0] !== e.externalExecute[1]) lines.push(`Execution by keys that are not members: ${arrow(e.externalExecute, allowed)} ${VERIFIED}`);
  if (e.changeIndex && e.changeIndex[0] !== e.changeIndex[1]) lines.push(`Multisig change index: ${arrow(e.changeIndex)}; it moves when the multisig executes one of its own config transactions ${VERIFIED}`);
  return lines;
}

function coralLines(e) {
  const lines = [...thresholdLines(e), ...keyLines(e, ' owner')];
  if (e.ownerSetSeqno && e.ownerSetSeqno[0] !== e.ownerSetSeqno[1]) lines.push(`Owner set sequence number: ${arrow(e.ownerSetSeqno)}; it goes up each time the owner list is replaced ${VERIFIED}`);
  return lines;
}

const atSlot = (slot) => (slot !== undefined && slot !== null ? `(${EVIDENCE_TEXT.verified}, slot ${num(slot)})` : VERIFIED);

/** Before, after and controller lines for each stake pool authority that changed. The poll path derives no address, so
 *  a program-derived stake deposit authority that is no known multisig's may be the pool's default: the line says that
 *  this was not checked. */
function stakePoolLines(e) {
  return Object.entries(POOL_AUTHORITY).flatMap(([field, name]) => {
    const change = e[field];
    if (!change) return [];
    const lines = [`${name} before: ${authorityText(change.before)} ${atSlot(change.before.slot)}`, `${name} after: ${authorityText(change.after)} ${VERIFIED}`, ...controllerLines(change.after, { of: change.after.address })];
    if (field === 'stakeDepositAuthority' && change.after.controller?.type === 'not_identified') lines.push('An alert does not check whether this is the default address that the stake pool program derives for the pool.');
    return lines;
  });
}

/** The lines between the title and the read slot, by event type. */
function eventBody(e) {
  const label = `${SUBJECT_LABEL[subjectGroup(e.type)]}: ${code(e.subject)}`;
  const role = ROLE[roleOf(e.type)];
  switch (e.type) {
    case 'program_redeployed': {
      const lines = [label, `Last-deployed slot: ${arrow(e.deploySlot)} ${VERIFIED}`];
      if (e.size && e.size[0] !== e.size[1]) lines.push(`${e.loader === 'loader_v4' ? 'Program' : 'ProgramData'} size: ${arrow(e.size)} bytes ${VERIFIED}`);
      if (e.authority?.address) lines.push(`Upgrade authority unchanged: ${authorityText(e.authority)} ${VERIFIED}`);
      return lines;
    }
    case 'program_resized':
      return [
        label,
        `${e.loader === 'loader_v4' ? 'Program' : 'ProgramData'} size: ${arrow(e.size)} bytes ${VERIFIED}`,
        `Last-deployed slot unchanged: ${num(e.deploySlot)} ${VERIFIED}`,
      ];
    case 'upgrade_authority_changed':
    case 'mint_authority_changed':
    case 'freeze_authority_changed': {
      const before = e.before?.address ? authorityText(e.before) : 'no authority';
      const at = e.before?.slot !== undefined && e.before?.slot !== null ? `(${EVIDENCE_TEXT.verified}, slot ${num(e.before.slot)})` : VERIFIED;
      return [label, `Before: ${before} ${at}`, `After: ${authorityText(e.after)} ${VERIFIED}`, ...controllerLines(e.after, { of: e.after?.address })];
    }
    case 'upgrade_authority_removed':
    case 'mint_authority_removed':
    case 'freeze_authority_removed': {
      const at = e.before?.slot !== undefined && e.before?.slot !== null ? `(${EVIDENCE_TEXT.verified}, slot ${num(e.before.slot)})` : VERIFIED;
      return [label, `Before: ${authorityText(e.before)} ${at}`, `Now: ${role.none}; ${role.means} ${VERIFIED}`];
    }
    case 'program_closed':
      return e.programData
        ? [label, `Its ProgramData account ${code(e.programData)} no longer exists, and the program account is not owned by loader v4 ${TWO_READS}`]
        : [label, `The program account no longer exists ${TWO_READS}`];
    case 'program_moved_to_loader_v4': {
      const lines = [label, `Its ProgramData account ${code(e.programData)} no longer exists; the program account is now owned by loader v4 ${VERIFIED}`];
      if (e.status) lines.push(`Status: ${escapeHtml(e.status)} ${VERIFIED}`);
      if (e.authority !== undefined) lines.push(`Authority: ${authorityText(e.authority)} ${VERIFIED}`, ...controllerLines(e.authority, { of: e.authority?.address }));
      lines.push('Watch now reads it as a loader-v4 program.');
      return lines;
    }
    case 'program_status_changed': {
      const lines = [label, `Status: ${escapeHtml(e.status[0])} → ${escapeHtml(e.status[1])} ${VERIFIED}`];
      if (e.status[1] === 'finalized') lines.push('A finalized program has no authority and can no longer be changed; Watch stops reading it.');
      if (e.status[1] === 'retracted') lines.push('A retracted program cannot be invoked until it is deployed again.');
      return lines;
    }
    case 'mint_closed':
      return [label, `The mint account no longer exists ${TWO_READS}`];
    case 'mint_recreated': {
      const lines = [label];
      if (e.why) lines.push(`Closed and created again since slot ${num(e.before?.slot ?? '?')}: ${reinitText(e)} ${VERIFIED}`);
      else lines.push(closedLine(e.closedSlot), `Created again: a ${tokenName(e.tokenProgram)} mint ${VERIFIED}`);
      lines.push(...roleLines('mint', e.mintAuthority, { of: true }), ...roleLines('freeze', e.freezeAuthority, { of: true }));
      if (e.before) {
        const b = e.before;
        const at = b.slot !== undefined && b.slot !== null ? `(${EVIDENCE_TEXT.verified}, slot ${num(b.slot)})` : VERIFIED;
        lines.push(`Before: mint authority ${orNone(b.mintAuthority)}; freeze authority ${orNone(b.freezeAuthority)} ${at}`);
      }
      return lines;
    }
    case 'program_recreated': {
      const lines = [label, closedLine(e.closedSlot), `Created again: a loader-v4 program, last deployed at slot ${num(e.deploySlot)}, status ${escapeHtml(e.status)} ${VERIFIED}`, ...roleLines('upgrade', e.authority, { of: true })];
      if (e.status === 'finalized') lines.push('A finalized program has no authority and can no longer be changed; Watch stops reading it.');
      return lines;
    }
    case 'squads_changed':
      return [label, ...squadsLines(e)];
    case 'squads_v3_changed':
      return [label, ...squadsV3Lines(e)];
    case 'coral_changed':
      return [label, ...coralLines(e)];
    case 'squads_closed':
    case 'squads_v3_closed':
    case 'coral_closed':
      return [label, `The multisig account no longer exists ${TWO_READS}`];
    case 'stake_pool_changed':
      return [label, ...stakePoolLines(e)];
    case 'stake_pool_closed':
      return [label, `The stake pool account no longer exists ${TWO_READS}`];
    case 'wallet_created':
      return [label, `Created: owner ${code(e.owner)}, ${num(e.space)} bytes of data${e.executable ? ', executable' : ''} ${VERIFIED}`];
    case 'wallet_closed':
      return [label, `The account no longer exists ${TWO_READS}`];
    case 'wallet_owner_changed':
      return [label, `Owner: ${code(e.owner[0])} → ${code(e.owner[1])} ${VERIFIED}`];
    case 'wallet_changed': {
      const lines = [label];
      if (e.space && e.space[0] !== e.space[1]) lines.push(`Data size: ${arrow(e.space)} bytes ${VERIFIED}`);
      if (e.executable && e.executable[0] !== e.executable[1]) lines.push(`Executable: ${arrow(e.executable, (x) => (x ? 'yes' : 'no'))} ${VERIFIED}`);
      return lines;
    }
    default:
      throw new TypeError(`no template for event type ${e.type}`);
  }
}

/** How many protocols of the dated census list use a program, or null for one the list does not name (the list covers
 *  25 protocols, so a missing program is no finding). The count alone, never a name; `table` is protocolUse.mjs. */
export function protocolUseLine(program, table = PROTOCOL_USE) {
  const n = Object.hasOwn(table.programs, program) ? table.programs[program] : 0;
  return n ? `${num(n)} of the ${num(table.protocols)} protocols in Qanary's census list of ${table.date} ${n === 1 ? 'uses' : 'use'} this program (a fixed list, not on-chain data).` : null;
}

/** The title of an alert. It says so when the change brings in a post-quantum key. */
function titleOf(e) {
  const isPq = (a) => a?.controller?.type === 'pq_account';
  if ((e.added ?? []).some(isPq)) return `${TITLES[e.type]}: post-quantum key added`;
  return [e.after, ...Object.keys(POOL_AUTHORITY).map((field) => e[field]?.after)].some(isPq) ? `${TITLES[e.type]}: post-quantum key` : TITLES[e.type];
}

const VIA_LABEL = Object.freeze({ program: 'program', mint: 'mint', stake_pool: 'stake pool' });

/** One recipient's text for an event. recipient: { via?, viaKind?: 'program' | 'mint' | 'stake_pool', lists?, admin? }:
 *  `via` adds the line that says through which watched program, mint or stake pool the chat follows the multisig; `lists`
 *  (store.watchersOf) the line that says the address is on the list of that many protocols the chat follows, without
 *  their names; `admin` adds the admin extras of canary events. */
export function renderEvent(event, recipient = {}, links) {
  if (event.type.startsWith('canary_')) return canaryAlert(event, recipient, links);
  const lines = [`<b>${titleOf(event)}</b>`, ...eventBody(event)];
  const use = subjectGroup(event.type) === 'program' ? protocolUseLine(event.subject) : null;
  if (use) lines.push(use);
  if (recipient.via) lines.push(`You follow this multisig through ${VIA_LABEL[recipient.viaKind] ?? 'program'} ${code(recipient.via)}.`);
  if (recipient.lists) lines.push(FOLLOW_TEXT.alert(recipient.lists, Boolean(recipient.via)));
  lines.push(readLine(event.slot), scanLine(event.subject, links));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Canary
//
// Canary events: { type, cluster = 'devnet', slot, confirmed, single? } plus, by type (single: read on one provider,
// since there is no second one; only the admin gets such a message, and it says so):
// - canary_tripped: { trippedSlot, claimer (null for all-zero bytes), balance, baseline } (lamports)
// - canary_signed: { signature, signatureSlot }
// - canary_drained: { balance, baseline }; canary_alive, canary_history_gap: nothing more
// - canary_missing (admin): { strikes }; canary_unconfirmed (admin): { primary, confirm } (the two statuses)
// - canary_program_redeployed: { deploySlot: [b, a] }; canary_program_authority_changed: { authority: [b, a] }
// `confirmed` is true when the two providers agree.

/** What the title line of each canary event says. */
const CANARY_TITLES = Object.freeze({
  canary_tripped: 'the tripped flag is set',
  canary_signed: 'the canary key signed a transaction',
  canary_drained: 'the honeypot is below its recorded baseline',
  canary_history_gap: 'not every transaction was read',
  canary_alive: 'status alive',
  canary_missing: 'account not read',
  canary_unconfirmed: 'the two providers disagree',
  canary_program_redeployed: 'bounty program redeployed',
  canary_program_authority_changed: 'bounty program upgrade authority changed',
});

/** Whether renderEvent has a text for an event type. Every type this version makes has one; an alert that still has
 *  chats to reach can hold a type of a newer version (index.mjs). */
export const hasTemplate = (type) => Object.hasOwn(TITLES, type) || Object.hasOwn(CANARY_TITLES, type);

const explorerUrl = (kind, id, cluster, links) => `${linksOf(links).explorer}/${kind}/${id}${cluster === 'mainnet' ? '' : `?cluster=${cluster}`}`;

function canaryFooter(cluster, links, explorer) {
  return [`Unaudited research on ${escapeHtml(cluster)}. ${escapeHtml(linksOf(links).bountyPage)}`, `Explorer: ${escapeHtml(explorer)}`];
}

const agree = (e) => (e.confirmed ? '; two providers agree' : '');
const SINGLE_NOTE = 'Read on the public devnet RPC alone: Watch has no second provider (HELIUS_API_KEY is not set), so subscribers were not told.';

function canaryLines(e, recipient, links) {
  const lines = canaryBody(e, recipient, links);
  if (!e.single || !recipient.admin) return lines;
  const at = lines.findIndex((l) => l.startsWith('Unaudited research'));
  return at === -1 ? [...lines, SINGLE_NOTE] : [...lines.slice(0, at), SINGLE_NOTE, ...lines.slice(at)];
}

function canaryBody(e, recipient, links) {
  const cluster = e.cluster ?? 'devnet';
  const title = `<b>Canary (${escapeHtml(cluster)}): ${CANARY_TITLES[e.type]}</b>`;
  const accountLink = explorerUrl('address', CANARY.account, cluster, links);
  switch (e.type) {
    case 'canary_tripped':
      return [
        title,
        e.claimer
          ? `Tripped at slot ${num(e.trippedSlot)}; claimer ${code(e.claimer)} (${EVIDENCE_TEXT.verified} at slot ${num(e.slot)}${agree(e)})`
          : `Tripped at slot ${num(e.trippedSlot)}; no claimer, so a honeypot drop tripped it (${EVIDENCE_TEXT.verified} at slot ${num(e.slot)}${agree(e)})`,
        `Honeypot: ${formatSol(e.balance)} SOL, recorded baseline ${formatSol(e.baseline)} SOL ${VERIFIED}`,
        ...canaryFooter(cluster, links, accountLink),
      ];
    case 'canary_signed':
      return [
        title,
        `The canary key signed transaction ${code(e.signature)} at slot ${num(e.signatureSlot)} (${EVIDENCE_TEXT.verified}: signer list${agree(e)}). The program does not take a signature as proof yet, so the flag is not set.`,
        ...canaryFooter(cluster, links, explorerUrl('tx', e.signature, cluster, links)),
      ];
    case 'canary_drained': {
      const lines = [
        title,
        `Honeypot ${formatSol(e.balance)} SOL is below its recorded baseline ${formatSol(e.baseline)} SOL (${EVIDENCE_TEXT.verified}${agree(e)}). The tripped flag is not set yet; check_honeypot, which anyone can send, sets it.`,
      ];
      if (recipient.admin) lines.push(`Send check_honeypot from /bounty now: ${escapeHtml(linksOf(links).bountyPage)}`);
      return [...lines, readLine(e.slot), ...canaryFooter(cluster, links, accountLink)];
    }
    case 'canary_history_gap':
      return [
        title,
        `More transactions mention the canary key than Watch reads; a signature by the key is not ruled out (${EVIDENCE_TEXT.not_identified}).`,
        ...canaryFooter(cluster, links, explorerUrl('address', CANARY.honeypot, cluster, links)),
      ];
    case 'canary_alive':
      return [title, `Tripped flag not set; honeypot at or above its recorded baseline ${VERIFIED}`, readLine(e.slot), ...canaryFooter(cluster, links, accountLink)];
    case 'canary_missing':
      return [
        title,
        `The canary account could not be read, or was not owned by the bounty program, on ${num(e.strikes ?? 2)} consecutive reads (${EVIDENCE_TEXT.not_read}). Nothing was sent to subscribers; check the cluster and the program as runbook section 2 describes.`,
        ...canaryFooter(cluster, links, accountLink),
      ];
    case 'canary_unconfirmed':
      return [
        title,
        `One provider reads ${escapeHtml(e.primary)} and the second provider reads ${escapeHtml(e.confirm)} after 3 reads (${EVIDENCE_TEXT.not_identified}). Nothing was sent to subscribers or the channel.`,
        ...canaryFooter(cluster, links, accountLink),
      ];
    case 'canary_program_redeployed':
      return [
        title,
        `Program ${code(CANARY.program)}: last-deployed slot ${arrow(e.deploySlot)} ${VERIFIED}`,
        readLine(e.slot),
        ...canaryFooter(cluster, links, explorerUrl('address', CANARY.program, cluster, links)),
      ];
    case 'canary_program_authority_changed':
      return [
        title,
        `Program ${code(CANARY.program)}: upgrade authority ${orNone(e.authority[0])} → ${orNone(e.authority[1])} ${VERIFIED}`,
        readLine(e.slot),
        ...canaryFooter(cluster, links, explorerUrl('address', CANARY.program, cluster, links)),
      ];
    default:
      throw new TypeError(`no template for event type ${e.type}`);
  }
}

export function canaryAlert(event, recipient = {}, links) {
  return canaryLines(event, recipient, links).join('\n');
}

const STATUS_TEXT = Object.freeze({
  alive: 'Tripped flag not set; honeypot at or above its recorded baseline',
  drained: 'Honeypot below its recorded baseline; the tripped flag is not set yet',
});

/**
 * The canary's state for /canary and /watch canary, from meta.canary ({ status, slot, tripped, trippedSlot,
 * claimer, balance, baseline, pd_slot, signed_sig, signed_slot, ... }), or a note that it was not read yet. The
 * surplus (balance above the baseline) appears here and nowhere else.
 */
export function canaryStatusReply(state, { cluster = 'devnet', watching = false } = {}, links) {
  const head = `<b>Canary (${escapeHtml(cluster)})</b>`;
  const footer = canaryFooter(cluster, links, explorerUrl('address', CANARY.account, cluster, links));
  const note = watching
    ? ["Watch sends this chat the canary's status changes once two providers read the same (the tripped flag set, a signature by the canary key, the honeypot below or back at its baseline) and changes to the bounty program."]
    : [];
  if (!state || state.slot === undefined || state.slot === null) return [head, 'Watch has not read the canary yet. Try again in a minute.', ...note, ...footer].join('\n');
  const at = `(${EVIDENCE_TEXT.verified} at slot ${num(state.slot)})`;
  const lines = [head];
  switch (state.status) {
    case 'tripped':
      lines.push(`Tripped flag set at slot ${num(state.trippedSlot)}; ${state.claimer ? `claimer ${code(state.claimer)}` : 'no claimer'} ${at}`);
      break;
    case 'signed':
      lines.push(`The canary key signed transaction ${code(state.signed_sig)} at slot ${num(state.signed_slot)} (${EVIDENCE_TEXT.verified}: signer list). The flag is not set.`);
      break;
    case 'history_gap':
      lines.push(`More transactions mention the canary key than Watch reads; a signature by the key is not ruled out (${EVIDENCE_TEXT.not_identified}).`);
      break;
    case 'missing':
      lines.push(`The canary account was not read on the latest reads (${EVIDENCE_TEXT.not_read}).`);
      break;
    default:
      lines.push(`${STATUS_TEXT[state.status] ?? STATUS_TEXT.alive} ${at}`);
  }
  if (state.balance !== undefined && state.baseline !== undefined && state.balance !== null && state.baseline !== null) {
    lines.push(`Honeypot ${code(CANARY.honeypot)}: ${formatSol(state.balance)} SOL, recorded baseline ${formatSol(state.baseline)} SOL ${VERIFIED}`);
    const surplus = BigInt(state.balance) - BigInt(state.baseline);
    if (surplus > 0n) lines.push(`Surplus: ${formatSol(surplus)} SOL above the baseline; the next check_honeypot raises the baseline to the balance ${VERIFIED}`);
  }
  if (state.pd_slot !== undefined && state.pd_slot !== null) lines.push(`Bounty program: last deployed at slot ${num(state.pd_slot)} ${VERIFIED}`);
  return [...lines, ...note, ...footer].join('\n');
}

/**
 * The silent daily line for the public channel: { date: 'YYYY-MM-DD', cluster, tripped, trippedSlot, confirmed,
 * balance, baseline, lastSignature: { signature, slot } | null, signatureLevel: 'verified' | 'not_identified',
 * deploySlot }.
 */
export function canaryDailyLine(d, links) {
  const cluster = d.cluster ?? 'devnet';
  const both = d.confirmed ? '; two providers agree' : '';
  const sig = d.lastSignature ? `${code(d.lastSignature.signature)} at slot ${num(d.lastSignature.slot)}` : 'none read in the last 24 h';
  return [
    `<b>Canary status, ${escapeHtml(d.date)} UTC</b> (${escapeHtml(cluster)})`,
    d.tripped ? `Tripped flag: set at slot ${num(d.trippedSlot)} (${EVIDENCE_TEXT.verified}${both})` : `Tripped flag: not set (${EVIDENCE_TEXT.verified}${both})`,
    `Honeypot ${code(CANARY.honeypot)}: ${formatSol(d.balance)} SOL, recorded baseline ${formatSol(d.baseline)} SOL ${VERIFIED}`,
    `Last signature by the canary key: ${sig} ${level(d.signatureLevel ?? 'verified')}`,
    `Bounty program: last deployed at slot ${num(d.deploySlot)} ${VERIFIED}`,
    `Unaudited research on ${escapeHtml(cluster)}. ${escapeHtml(linksOf(links).bountyPage)}`,
  ].join('\n');
}

/** The public post of docs/canary-runbook.md section 4, filled in. `<...>` marks what the founder fills in. */
export function canaryDraftText({ status, cluster = 'devnet', claimer = null, transactionLink = null, slot }) {
  const observed =
    status === 'signed'
      ? 'the canary key signed a transaction. The program cannot record a signature as proof yet, so the on-chain flag is not tripped'
      : claimer
        ? 'the canary flag tripped, by a bounty claim'
        : 'the canary flag tripped, after its honeypot fell below its baseline';
  const wallet = status === 'signed' ? ' If wallet access is on, turn it off with a post-quantum signature.' : '';
  return [
    `Qanary canary (${cluster}): ${observed}.`,
    `Transaction: ${transactionLink ?? '<explorer link>'}, slot ${num(slot)}.`,
    'What it means: someone produced a valid signature for an Ed25519 key whose private key nobody knows. Treat Ed25519 keys as broken.',
    `Qanary Vault users: move funds only with post-quantum signatures, and not into an Ed25519 wallet.${wallet}`,
    'Record: <issue link>',
  ].join('\n');
}

/**
 * The admin's message for a tripped or signed canary, sent after the two providers agree: the runbook text ready to
 * post by hand. Watch never posts it. event: a canary_tripped or canary_signed event.
 */
export function canaryDraft(event, links) {
  const cluster = event.cluster ?? 'devnet';
  const signed = event.type === 'canary_signed';
  const text = canaryDraftText({
    status: signed ? 'signed' : 'tripped',
    cluster,
    claimer: event.claimer ?? null,
    transactionLink: signed ? explorerUrl('tx', event.signature, cluster, links) : null,
    slot: signed ? event.signatureSlot : event.trippedSlot,
  });
  const lines = [
    `<b>Draft for the channel and X: canary ${signed ? 'signed' : 'tripped'} (${escapeHtml(cluster)})</b>`,
    'Watch has not posted this and will not. Check it on a second source as runbook section 2 describes, fill in what is in angle brackets, then post it by hand.',
    ...(event.single ? [SINGLE_NOTE] : []),
  ];
  if (!signed) lines.push(`Find the transaction at slot ${num(event.trippedSlot)} on the canary account: ${escapeHtml(explorerUrl('address', CANARY.account, cluster, links))}`);
  return [...lines, `<pre>${escapeHtml(text)}</pre>`].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Replies to /watch

/**
 * The reply to a successful /watch. `subject` is the subjects row ({ address, kind }); `facts` what resolve.mjs read:
 * - program: { loader: 'upgradeable', deploySlot, authority: Authority | null, slot }
 * - program_v4: { deploySlot, status, authority: Authority | null, slot }
 * - mint: { tokenProgram: 'token' | 'token_2022', mintAuthority: Authority | null, freezeAuthority: Authority | null,
 *   slot }
 * - squads_v4: { summary: summarizeSquadsV4(d) (with rentCollector), vaults: [address of vault 0, 1, 2, 3],
 *   linked: [{ program, vault_index }], slot }
 * - squads_v3: { summary: summarizeSquadsV3(d) (with changeIndex and externalExecute), authorities: [the multisig,
 *   address of authority 1, 2, 3, 4], linked: [{ program, authority_index }], slot }
 * - coral_multisig: { summary: summarizeCoral(d) (with ownerSetSeqno and nonce), signer (null when the nonce gives
 *   no address), linked: [{ program }], slot }
 * - stake_pool: { program, poolMint (addresses), manager: Authority, staker: Authority, stakeDepositAuthority:
 *   Authority, slot }
 * - wallet: { exists, owner, space, executable, slot }
 */
export function baselineReply(subject, facts, links) {
  const f = { ...subject, ...facts };
  const a = f.address;
  const lines = [];
  const authorityLines = (role, auth) => roleLines(role, auth);
  switch (f.kind) {
    case 'program':
      lines.push(`<b>Now watching</b> program ${code(a)} (upgradeable loader)`, `Last deployed at slot ${num(f.deploySlot)} ${VERIFIED}`, ...authorityLines('upgrade', f.authority));
      break;
    case 'program_v4':
      lines.push(`<b>Now watching</b> program ${code(a)} (loader v4)`, `Last deployed at slot ${num(f.deploySlot)} ${VERIFIED}`, `Status: ${escapeHtml(f.status)} ${VERIFIED}`, ...authorityLines('upgrade', f.authority));
      break;
    case 'mint':
      lines.push(`<b>Now watching</b> mint ${code(a)} (${f.tokenProgram === 'token_2022' ? 'Token-2022' : 'Token'})`, ...authorityLines('mint', f.mintAuthority), ...authorityLines('freeze', f.freezeAuthority));
      if (f.tokenProgram === 'token_2022') lines.push('Token-2022 extension authorities are not followed by Watch v0.1; Scan shows them.');
      break;
    case 'squads_v4': {
      const s = f.summary;
      lines.push(`<b>Now watching</b> Squads v4 multisig ${code(a)}`, `${factText(squadsFacts(s))} ${VERIFIED}`);
      if (s.rentCollector !== undefined) lines.push(`Rent collector: ${orNone(s.rentCollector)} ${VERIFIED}`);
      if (f.vaults?.length) lines.push(`Vaults 0 to ${f.vaults.length - 1}: ${f.vaults.map(code).join(', ')} (${EVIDENCE_TEXT.verified}: derived from ${code(a)})`);
      for (const l of f.linked ?? []) lines.push(`Program ${code(l.program)}: its upgrade authority is vault ${l.vault_index} of this multisig, so its watchers now follow this multisig too ${VERIFIED}`);
      break;
    }
    case 'squads_v3': {
      const s = f.summary;
      const derived = (f.authorities?.length ?? 1) - 1;
      lines.push(
        `<b>Now watching</b> Squads v3 multisig ${code(a)}`,
        `${factText(squadsV3Facts(s))} ${VERIFIED}`,
        `Multisig change index ${num(s.changeIndex)}; authority counter (authority_index, which add_authority raises) ${num(s.authority_index_max)}; execution by keys that are not members: ${allowed(s.externalExecute)} ${VERIFIED}`,
      );
      // squads-mpl lets a transaction use any authority index of 1 or above, whatever the counter says, so the
      // derived range is stated for every multisig, not only for one whose counter is past it.
      if (derived > 0) {
        lines.push(
          `Authorities 1 to ${derived}: ${f.authorities.slice(1).map(code).join(', ')}; authority 0 is the multisig itself (${EVIDENCE_TEXT.verified}: derived from ${code(a)})`,
          `Watch derives authorities 1 to ${derived}; a program whose upgrade authority is authority ${derived + 1} or above of this multisig reads "not identified".`,
        );
      }
      for (const l of f.linked ?? []) {
        const which = l.authority_index === 0 ? 'this multisig itself (authority 0)' : `authority ${l.authority_index} of this multisig`;
        lines.push(`Program ${code(l.program)}: its upgrade authority is ${which}, so its watchers now follow this multisig too ${VERIFIED}`);
      }
      break;
    }
    case 'coral_multisig': {
      const s = f.summary;
      lines.push(`<b>Now watching</b> Coral multisig ${code(a)}`, `${factText(coralFacts(s))} ${VERIFIED}`, `Owner set sequence number ${num(s.ownerSetSeqno)} ${VERIFIED}`);
      lines.push(
        f.signer
          ? `Signer: ${code(f.signer)} (${EVIDENCE_TEXT.verified}: derived from ${code(a)} and its stored nonce ${num(s.nonce)})`
          : `Signer: none; the stored nonce ${num(s.nonce)} gives no program-derived address ${VERIFIED}`,
      );
      for (const l of f.linked ?? []) lines.push(`Program ${code(l.program)}: its upgrade authority is the signer of this multisig, so its watchers now follow this multisig too ${VERIFIED}`);
      break;
    }
    case 'stake_pool':
      lines.push(`<b>Now watching</b> stake pool ${code(a)}`, `Stake pool program ${code(f.program)}; pool mint ${code(f.poolMint)} ${VERIFIED}`);
      for (const [field, name] of Object.entries(POOL_AUTHORITY)) lines.push(`${name}: ${authorityText(f[field])} ${VERIFIED}`, ...controllerLines(f[field], { of: f[field].address }));
      lines.push(POOL_NOT_FOLLOWED);
      break;
    case 'wallet':
      lines.push(`<b>Now watching</b> account ${code(a)}`);
      lines.push(
        f.exists
          ? `Owner ${code(f.owner)}, ${num(f.space)} bytes of data${f.executable ? ', executable' : ''} ${VERIFIED}`
          : `No account exists at this address yet ${VERIFIED}`,
      );
      lines.push('Watch reports when the account is created or closed, or when its owner or size changes; it does not read its transactions in this version.');
      break;
    default:
      throw new TypeError(`no baseline template for kind ${f.kind}`);
  }
  lines.push(LATENCY);
  if (f.slot !== undefined && f.slot !== null) lines.push(readLine(f.slot));
  lines.push(scanLine(a, links));
  return lines.join('\n');
}

/**
 * Why /watch follows nothing at an address. `refusal` is a code with details, as resolve.mjs returns it:
 * { code, ... } with code one of: nothing, nonce, immutable_program ({ loader }), builtin, finalized_v4,
 * closed_program ({ programData }), program_data, buffer, token_account ({ mint? }), spl_multisig ({ summary }),
 * stake_pool_account ({ owner }), not_followed ({ owner }).
 * A plain string is shown escaped.
 */
export function refusalReply(refusal, address, links) {
  if (typeof refusal === 'string') return escapeHtml(refusal);
  const a = code(address);
  const scan = scanLine(address, links);
  switch (refusal?.code) {
    case 'nonce':
      return `${a} is a nonce account; Watch does not follow nonce accounts ${VERIFIED}\n${scan}`;
    case 'immutable_program':
      return `${a} is a program of ${escapeHtml(refusal.loader ?? 'a loader without upgrades')}, which has no upgrade instruction: no key can change it ${VERIFIED}\n${scan}`;
    case 'builtin':
      return `${a} is a builtin program, changed by validator releases and feature activation, not by a key ${VERIFIED}\n${scan}`;
    case 'finalized_v4':
      return `${a} is a finalized loader-v4 program: no authority can change this program ${VERIFIED}\n${scan}`;
    case 'closed_program':
      return `${a} is a closed program: its ProgramData account${refusal.programData ? ` ${code(refusal.programData)}` : ''} no longer exists, so no key can change it ${VERIFIED}\n${scan}`;
    case 'program_data':
      return `${a} is a ProgramData account. Send the program id instead: /watch &lt;program id&gt;.`;
    case 'buffer':
      return `${a} is a program buffer account. Send the program id instead: /watch &lt;program id&gt;.`;
    case 'token_account':
      return `${a} is a token account; Watch follows mints.${refusal.mint ? ` Its mint is ${code(refusal.mint)}: send /watch ${code(refusal.mint)}.` : ''}`;
    case 'spl_multisig':
      return `${a} is an ${factText(keyFacts(refusal.summary))} ${VERIFIED}. Watch follows the mints it controls: send /watch &lt;mint&gt;.\n${scan}`;
    case 'stake_pool_account':
      return `${a} belongs to stake pool program ${code(refusal.owner)} but is not a stake pool ${VERIFIED}. Send the address of the pool: /watch &lt;stake pool&gt;.\n${scan}`;
    case 'not_followed':
      return `Watch v0.1 does not follow accounts owned by ${code(refusal.owner)}. Scan shows what it can read.\n${scan}`;
    default:
      return 'Nothing for Watch to follow at this address.';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// /list

/** Characters kept free in each part of a long list for its "Part 1 of 2. ..." line and the line breaks around it. */
const PART_LINE_ROOM = 80;

/**
 * The reply to /list. `list`: { watches, followed } as store.listWatches() gives them, with
 * - for the whole chat: total and limit (how many addresses it follows and may follow), and protocols, one entry per
 *   protocol it follows: { slug, name, addresses (how many it follows for it), differ (how many addresses are among these
 *   or on its list now but not both, null for a protocol that left the list) }. A protocol takes one line: with every
 *   protocol followed, writing out each address would take nine messages;
 * - for /list <protocol>: protocol ({ slug, name }) alone, and the addresses it brings are written out.
 * `factsOf(row)` returns the decoded fingerprint of a subjects row (detectors.decodeFingerprint) or null when it cannot
 * be decoded:
 * - program: { deploySlot, authority }; program_v4: { deploySlot, authority, status }
 * - mint: { mintAuthority, freezeAuthority }; squads_v4: { threshold, timeLockSeconds, members, configAuthority }
 * - squads_v3: { threshold, keys, msChangeIndex }; coral_multisig: { threshold, owners, ownerSetSeqno }
 * - stake_pool: { manager, staker, stakeDepositAuthority }
 * - wallet: { exists, owner, space, executable }
 * Lines name key facts without curve checks, so a long list costs no CPU; Scan has the rest.
 * A list longer than one Telegram message comes in parts of whole lines: `part` (from 1; a number past the last part
 * gives the last one) picks one, and its closing lines say how to get the next. The chat asks for each part, so nothing
 * is queued: a queued part would hold back the chat's alerts, and an update that Telegram delivers twice would send it
 * twice.
 */
export function listReply({ watches, followed, protocol = null, protocols = [], total, limit }, factsOf = () => null, links, part = 1) {
  if (!protocol && !watches.length && !protocols.length) return `This chat follows ${total} of ${limit} addresses. Send /watch &lt;address&gt; or /follow to start, or /help.`;
  const lines = watches.map((w) => (w.subject === 'canary' ? 'Canary (devnet): /canary shows its status' : listLine(w, factsOf)));
  const heading = protocol
    ? `<b>${escapeHtml(protocol.name)}: ${addresses(watches.length)}</b>`
    : `<b>This chat follows ${total} of ${limit} addresses</b>${watches.some((w) => w.subject === 'canary') ? ' and the canary' : ''}`;
  const blocks = protocols.length
    ? [[heading, ...FOLLOW_TEXT.list(protocols)].join('\n'), ...(lines.length ? [['<b>Watched by address</b>', ...lines].join('\n')] : [])]
    : [[heading, ...lines].join('\n')];
  if (followed.length) blocks.push(['<b>Followed through a watched program, mint or stake pool</b>', ...followed.map((f) => listLine(f, factsOf, ` through ${code(f.via)}`))].join('\n'));
  const footer = `Facts are from the latest finalized read. Scan: ${escapeHtml(linksOf(links).scanBase)}&lt;address&gt;`;
  const parts = digest(blocks, MAX_MESSAGE - footer.length - PART_LINE_ROOM);
  const n = Math.min(Math.max(1, part), parts.length);
  const next = n < parts.length ? ` Send /list ${protocol ? `${protocol.slug} ` : ''}${n + 1} for the next part.` : '';
  return [parts[n - 1], '', ...(parts.length > 1 ? [`Part ${n} of ${parts.length}.${next}`] : []), footer].join('\n');
}

const KIND_LABEL = Object.freeze({
  program: 'Program',
  program_v4: 'Program (loader v4)',
  mint: 'Mint',
  squads_v4: 'Squads v4 multisig',
  squads_v3: 'Squads v3 multisig',
  coral_multisig: 'Coral multisig',
  stake_pool: 'Stake pool',
  wallet: 'Account',
});
const countOf = (list, n) => (Array.isArray(list) ? list.length : n);

function listLine(row, factsOf, through = '') {
  const head = `${KIND_LABEL[row.kind] ?? 'Address'} ${code(row.subject)}${through}`;
  if (!row.kind || row.fp === null || row.fp === undefined) return `${head}: ${EVIDENCE_TEXT.not_read}`;
  // The slot of the first read, or of the one that found the latest change.
  const since = row.slot !== null && row.slot !== undefined ? `; no change seen since slot ${num(row.slot)}` : '';
  if (row.fp === '-') return `${head}: no account at this address${since} ${VERIFIED}`;
  let f = null;
  try {
    f = factsOf(row);
  } catch {
    f = null;
  }
  if (!f) return `${head}: ${EVIDENCE_TEXT.not_read}`;
  const auth = (name, a) => `${name} ${a ? code(a) : 'none'}`;
  let text;
  switch (row.kind) {
    case 'program':
      text = `last deployed at slot ${num(f.deploySlot)}; ${auth('upgrade authority', f.authority)}`;
      break;
    case 'program_v4':
      text = `${escapeHtml(f.status)}, last deployed at slot ${num(f.deploySlot)}; ${auth('authority', f.authority)}`;
      break;
    case 'mint':
      text = `${auth('mint authority', f.mintAuthority)}; ${auth('freeze authority', f.freezeAuthority)}`;
      break;
    case 'squads_v4': {
      const n = countOf(f.members, f.members);
      text = `${f.threshold} of ${n} members, time lock ${f.timeLockSeconds} s; ${f.configAuthority ? `config authority ${code(f.configAuthority)}` : 'no config authority'}`;
      break;
    }
    case 'squads_v3':
      text = `${f.threshold} of ${countOf(f.keys, f.members)} members; multisig change index ${num(f.msChangeIndex)}`;
      break;
    case 'coral_multisig':
      text = `${f.threshold} of ${countOf(f.owners, f.members)} owners; owner set sequence number ${num(f.ownerSetSeqno)}`;
      break;
    case 'stake_pool':
      text = `${auth('manager', f.manager)}; ${auth('staker', f.staker)}; ${auth('stake deposit authority', f.stakeDepositAuthority)}`;
      break;
    case 'wallet':
      text = f.exists ? `owner ${code(f.owner)}, ${num(f.space)} bytes${f.executable ? ', executable' : ''}` : 'no account at this address';
      break;
    default:
      return `${head}: ${EVIDENCE_TEXT.not_read}`;
  }
  return `${head}: ${text}${since} ${VERIFIED}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Following a protocol

const countText = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const addresses = (n) => countText(n, 'address', 'addresses');
/** "a", "a and b", "a, b and c". */
const joined = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
const namesOf = (protocols) => joined(protocols.map((p) => escapeHtml(p.name)));
const unfollowOf = (protocols) => joined(protocols.map((p) => code(`/unfollow ${p.slug}`)));
const onLists = (protocols) => `on the ${protocols.length === 1 ? 'list' : 'lists'} of ${namesOf(protocols)}`;
const capacityLine = (total, limit) => `This chat follows ${total} of ${limit} addresses.`;

/** Every text about followed protocols. `protocol` is { slug, name }. Names appear in the answers to /follow, /unfollow,
 *  /list, /watch and /unwatch alone; an alert gives a count (alert). */
export const FOLLOW_TEXT = Object.freeze({
  /** /follow. list: { date, protocols: [{ slug, name, addresses, followed }], tracker }, tracker (the key tracker's list) as
   *  one of the protocols, or none. */
  guide: ({ date, protocols, tracker }, { total, limit }) =>
    [
      '<b>Protocols this chat can follow</b>',
      `Watch follows the programs and stake pools on the list of a protocol, its own and those of other teams it uses, and the multisigs behind them. A multisig is an account that several keys control together. A stake pool is an account through which many holders stake their SOL together. List of ${date}.`,
      '',
      ...protocols.map((p) => `${code(`/follow ${p.slug}`)}  ${escapeHtml(p.name)}: ${addresses(p.addresses)}${p.followed ? ', followed' : ''}`),
      '',
      ...(tracker ? [`${code(`/follow ${tracker.slug}`)}  ${escapeHtml(tracker.name)}: the ${countText(tracker.addresses, 'multisig', 'multisigs')} of qanary.xyz/keys${tracker.followed ? ', followed' : ''}. Watch reports each new signer and what kind of key it is.`, ''] : []),
      'Each address counts once, also when several protocols share it. The multisigs behind them do not count.',
      capacityLine(total, limit),
    ].join('\n'),
  /** /follow <protocol>. read: resolve.readProtocol(); stored: store.followProtocol(); shared: how many of the addresses
   *  the chat follows for another reason too. */
  following: (protocol, { read, stored, shared, limit }) => {
    const pools = read.rows.filter((r) => r.kind === 'stake_pool').length;
    const programs = read.subjects.length - pools;
    const poolAuthorities = read.edges.length - programs;
    const parts = [programs && countText(programs, 'program', 'programs'), pools && countText(pools, 'stake pool', 'stake pools')].filter(Boolean);
    const unlinkedPrograms = programs - stored.programs;
    const unlinkedRoles = poolAuthorities - stored.roles;
    const one = read.subjects.length === 1;
    const leftOut = (why, reason) => {
      const left = read.left.filter((l) => l.why === why).map((l) => code(l.address));
      return left.length ? [`Not followed, as ${reason(left.length === 1)} now: ${left.join(', ')} ${VERIFIED}`] : [];
    };
    return [
      `<b>Now following ${escapeHtml(protocol.name)}</b>`,
      `${joined(parts)} ${VERIFIED}`,
      ...(stored.multisigs ? [`${countText(stored.multisigs, 'multisig', 'multisigs')} behind ${one ? 'it' : 'them'} ${VERIFIED}. ${stored.multisigs === 1 ? 'It does' : 'They do'} not count to the limit.`] : []),
      ...(unlinkedPrograms
        ? [`For ${programs === 1 ? 'the program' : `${unlinkedPrograms} of the ${programs} programs`} Watch names no multisig: the upgrade authority is one key, a governance program or an address it could not identify. A change of that authority is still reported.`]
        : []),
      ...(unlinkedRoles
        ? [`A stake pool has three authorities: a manager, a staker and a stake deposit authority. For ${unlinkedRoles} of the ${poolAuthorities} here Watch names no multisig. A change of ${unlinkedRoles === 1 ? 'it' : 'them'} is still reported, and ${code(`/list ${protocol.slug}`)} shows each one.`]
        : []),
      ...leftOut('fixed', (single) => `no key can change ${single ? 'it' : 'them'}`),
      ...leftOut('no_pool', (single) => (single ? 'it holds no stake pool' : 'they hold no stake pool')),
      ...(stored.dropped ? [`This follow no longer covers ${addresses(stored.dropped)} it had before.`] : []),
      ...(shared
        ? [`${one ? 'This address' : `${shared} of these addresses`} ${shared === 1 ? 'is' : 'are'} also followed for another protocol or by a /watch of this chat, so ${shared === 1 ? 'it counts' : 'they count'} once.`]
        : []),
      capacityLine(stored.total, limit),
      LATENCY,
      readLine(read.slot),
      `${code(`/unfollow ${protocol.slug}`)} stops it.`,
    ].join('\n');
  },
  /** /follow key-tracker. protocol: { slug, name, date }; the other arguments as for following(). */
  followingTracker: (protocol, { read, stored, shared, limit }) =>
    [
      `<b>Now following ${escapeHtml(protocol.name)}</b>`,
      `${countText(read.subjects.length, 'multisig', 'multisigs')}, as qanary.xyz/keys listed them on ${escapeHtml(protocol.date)}. Each can change at least one program.`,
      'Watch reports a new signer and what kind of key it is: an Ed25519 key, the vault of another multisig, a post-quantum key of an account program Qanary has reviewed, or not identified.',
      ...(stored.dropped ? [`This follow no longer covers ${addresses(stored.dropped)} it had before.`] : []),
      ...(shared ? [`${countText(shared, 'multisig here is', 'multisigs here are')} also followed for another reason and ${shared === 1 ? 'counts' : 'count'} once.`] : []),
      capacityLine(stored.total, limit),
      LATENCY,
      `${code(`/unfollow ${protocol.slug}`)} stops it.`,
    ].join('\n'),
  noRoom: (protocol, { missing, total, limit }) =>
    `Following ${escapeHtml(protocol.name)} needs ${countText(missing, 'more address', 'more addresses')}, and this chat has ${Math.max(0, limit - total)} left: it follows ${total} of ${limit}. Nothing was added. /unwatch &lt;address&gt; and /unfollow &lt;protocol&gt; make room.`,
  readFailed: (protocol) => `Watch could not read the accounts of ${escapeHtml(protocol.name)} just now, and nothing was added. Try again in a few minutes.`,
  nothing: (protocol) => `Nothing on the list of ${escapeHtml(protocol.name)} can be followed now: no key can change its programs any more.`,
  unknown: () => 'No protocol with this name is on the list. /follow shows the list.',
  /** /unfollow <protocol>. result: store.unfollowProtocol(). */
  stopped: (protocol, { removed, stayed, total }, limit) =>
    [
      `<b>Stopped following ${escapeHtml(protocol.name)}</b>`,
      `${addresses(removed)} removed.${stayed ? ` ${stayed} ${stayed === 1 ? 'stays' : 'stay'}, because another followed protocol or a /watch of this chat needs ${stayed === 1 ? 'it' : 'them'}.` : ''}`,
      capacityLine(total, limit),
    ].join('\n'),
  notFollowing: (protocol) => `This chat does not follow ${escapeHtml(protocol.name)}. /follow shows what it can follow.`,
  usageUnfollow: () => 'Send /unfollow &lt;protocol&gt;, with a name that /list shows.',
  /** /watch of an address the chat follows through `protocols`. */
  watchedToo: (a, protocols) => `This chat already follows ${code(a)} as part of ${namesOf(protocols)}. It now has its own watch too, so it stays after ${unfollowOf(protocols)}. It still counts once.`,
  /** /unwatch of such an address; removed: whether it had a watch of its own. */
  stillFollowed: (a, protocols, removed) => {
    const stop = `${unfollowOf(protocols)} ${protocols.length === 1 ? 'stops' : 'stop'} that.`;
    return removed
      ? `The chat's own watch of ${code(a)} is removed. Watch still follows the address, because it is ${onLists(protocols)}. ${stop}`
      : `This address is ${onLists(protocols)}, which this chat follows, so Watch still follows it. ${stop}`;
  },
  /** The lines of /list for `protocols` (see listReply). */
  list: (protocols) => [
    '<b>Lists</b>',
    ...protocols.map((p) => {
      const head = `${escapeHtml(p.name)}: ${addresses(p.addresses)}`;
      if (p.differ === null) return `${head}; no longer a list Watch has, ${unfollowOf([p])} stops it`;
      return p.differ ? `${head}; its list differs by ${addresses(p.differ)}. ${code(`/follow ${p.slug}`)} reads the list again and names what it leaves out` : `${head}, ${code(`/list ${p.slug}`)} shows them`;
    }),
    'An address counts once, also when several lists share it.',
  ],
  /** The line of an alert; through: whether it is about the address a multisig is followed through. */
  alert: (lists, through) => `${through ? 'That' : 'This'} address is on ${lists === 1 ? 'a list' : `${lists} lists`} you follow.`,
});

// ---------------------------------------------------------------------------------------------------------------
// Commands and the bot profile

/** setMyCommands. */
export const BOT_COMMANDS = Object.freeze([
  { command: 'watch', description: 'Follow a program, mint, multisig (Squads v4 or v3, Coral), stake pool or wallet' },
  { command: 'follow', description: 'Follow every listed address of a protocol, or see the list' },
  { command: 'list', description: 'Show what this chat follows' },
  { command: 'unwatch', description: 'Stop following an address, the canary, or all' },
  { command: 'unfollow', description: 'Stop following a protocol' },
  { command: 'weekly', description: 'Turn the summary on Mondays on or off' },
  { command: 'request', description: 'Ask for access to the closed beta' },
  { command: 'canary', description: 'Show the devnet canary status' },
  { command: 'help', description: 'What Watch reads, evidence levels, limits, data kept' },
  { command: 'stop', description: "Delete this chat's watches and data" },
  { command: 'id', description: "Show this chat's id" },
]);

/** setMyDescription (up to 512 characters) and setMyShortDescription (up to 120). */
export const BOT_DESCRIPTION =
  'Qanary Watch reads public Solana accounts and reports when the authority over a program, mint, multisig (Squads v4, Squads v3, Coral) or stake pool changes, with the evidence level of every fact: verified on-chain, inferred from history, or not identified. Free while in beta.';
export const BOT_SHORT_DESCRIPTION = 'Reports authority changes of Solana programs, mints, multisigs and stake pools, with evidence levels.';

/** /help. limits: config.limits. */
export function helpReply(limits) {
  return [
    '<b>Qanary Watch</b>',
    'Watch reads public Solana accounts and tells this chat when the authority over a program, mint, multisig (Squads v4, Squads v3 or Coral) or stake pool changes, and when a watched account is created, closed or changes owner. It reports changes after they execute.',
    '',
    '/watch &lt;address&gt;: follow a program id, a mint, a Squads v4, Squads v3 or Coral multisig, a stake pool, or a wallet',
    `Stake pools: Watch follows the manager, the staker and the stake deposit authority. ${POOL_NOT_FOLLOWED}`,
    '/watch canary: follow the devnet canary',
    '/unwatch &lt;address&gt;, /unwatch canary, /unwatch all: stop following',
    '/follow: the protocols this chat can follow, and how many addresses it follows and may follow',
    "/follow &lt;protocol&gt;: follow the programs and stake pools on a protocol's list, and the multisigs behind them",
    '/follow key-tracker: follow the multisigs of the key tracker, qanary.xyz/keys, and see what kind of key each new signer is',
    '/unfollow &lt;protocol&gt;: stop following a protocol; an address that another followed protocol or a /watch needs stays',
    '/list: what this chat follows',
    '/list &lt;protocol&gt;: the addresses followed for one protocol',
    '/weekly on, /weekly off: a summary on Mondays of the changes in the week before; it is on at the start',
    '/request &lt;team or protocol&gt;: ask for access while Watch is in its closed beta',
    '/canary: the canary status',
    "/stop: delete this chat's watches and data",
    "/id: this chat's id",
    '',
    'Every fact line ends with its evidence level:',
    `${EVIDENCE_TEXT.verified}: read from the account itself at a finalized slot;`,
    `${EVIDENCE_TEXT.inferred}: read from recent transactions, not from an account;`,
    `${EVIDENCE_TEXT.not_identified}: Watch could not tell who controls the address.`,
    '',
    `Limits: ${limits.maxWatchesPerChat} addresses per chat, ${limits.maxWalletsPerChat} of them wallets; an address counts once, however many protocols and watches need it; ${limits.addsPerChatPerDay} /watch and /follow per chat per UTC day; ${limits.commandsPerChatPerMin} commands per minute.`,
    'Latency: Watch reads finalized state about once a minute. With many addresses a full pass takes a few minutes; a change that is undone between two reads is not seen, and a scheduled read can be skipped.',
    REPLIES.groupAdmin(),
    'Free while in beta.',
    "Stored: this chat's id and type, the addresses and protocols it follows, timestamps and counters, and the text after /request until it is answered, for at most 30 days. Not stored: names, usernames or other message text. /stop deletes this chat's data; removing the bot or blocking it does too.",
  ].join('\n');
}

export const REPLIES = Object.freeze({
  welcome: (open) =>
    [
      '<b>Qanary Watch</b>',
      'Watch tells this chat when the authority over a Solana program, mint, multisig or stake pool changes, with the evidence level of every fact.',
      'Send /watch &lt;address&gt; to follow one address, /follow to see the protocols this chat can follow, or /help for what Watch reads and keeps.',
      ...(open ? [] : ['Watch is in a closed beta: /watch and /follow work in a chat that has access. Send /request to ask for it.']),
    ].join('\n'),
  closedBeta: (protocol = null) =>
    `Watch is in a closed beta: /watch and /follow work in a chat that has access. Send ${protocol ? code(`/request ${protocol}`) : '/request'} to ask for it. Watch tells this chat when the request is answered.`,
  inviteAccepted: () => 'Invite accepted. This chat can now use /watch and /follow.',
  inviteInvalid: () => 'This invite code is not valid.',
  inviteNotNeeded: () => 'Watch is open to every chat; no invite is needed.',
  usageWatch: () => 'Send /watch &lt;address&gt; with a program id, a mint, a Squads v4, Squads v3 or Coral multisig, a stake pool, or a wallet address, or /watch canary.',
  usageUnwatch: () => 'Send /unwatch &lt;address&gt;, /unwatch canary or /unwatch all.',
  nothing: () => 'Nothing for Watch to follow at this address.',
  alreadyWatching: (a) => `This chat already watches ${code(a)}. /list shows what it follows.`,
  limitWatches: (n, limit) => `This chat follows ${n} of ${limit} addresses, the most Watch allows per chat. /unwatch &lt;address&gt; and /unfollow &lt;protocol&gt; make room.`,
  limitWallets: (n) => `This chat follows ${n} wallets, the most Watch allows per chat. Send /unwatch &lt;address&gt; to make room.`,
  limitDaily: (n) => `This chat has sent ${n} /watch and /follow requests today, the most Watch allows per UTC day. Try again after 00:00 UTC.`,
  capacityToday: () => 'Watch is at capacity today; try again after 00:00 UTC.',
  capacityTotal: () => 'Watch follows as many addresses as it can for now; try again later.',
  readFailed: () => 'Watch could not read this address just now. Try again in a few minutes.',
  paused: () => 'Watch is paused for maintenance; /watch and /follow work again once it resumes.',
  groupAdmin: () => 'In a group, /watch, /unwatch, /follow, /unfollow, /weekly, /request and /stop need a chat admin.',
  removed: (a) => `Stopped watching ${a === 'canary' ? 'the canary' : code(a)}.`,
  notWatching: (a) => `This chat does not watch ${a === 'canary' ? 'the canary' : code(a)}.`,
  stopped: () => "Watch deleted this chat's watches and queued messages. Send /start to begin again.",
  canaryAlready: () => 'This chat already follows the canary. /canary shows its status.',
  tooMany: () => 'Too many commands from this chat; wait a minute.',
  unknown: () => 'Unknown command. /help lists the commands Watch understands.',
  weekly: (on) =>
    on
      ? 'The weekly summary is on: each Monday Watch sends this chat, without a sound, how many addresses it follows and what changed at them in the week before. /weekly off stops it.'
      : 'The weekly summary is off. Alerts still come as changes happen. /weekly on starts it again.',
  id: (chatId) => `This chat's id is ${code(String(chatId))}.`,
  opened: () => 'Watch is open: /watch and /follow work in every chat.',
  closed: () => 'Watch is closed again: /watch and /follow need access, through the invite link or an approved /request.',
  pausedNow: () => 'Watch is paused: ticks read nothing and send nothing, and /watch and /follow wait. /resume restarts them.',
  resumed: () => 'Watch resumed.',
});

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const day = (ms) => DAY.format(ms);
const answers = (no) => `/approve_${no} or /decline_${no}`;
const CHAT_KIND = Object.freeze({ private: 'a private chat', group: 'a group', supergroup: 'a group' });
const chatKind = (type) => CHAT_KIND[type] ?? 'a chat';

/** The texts about access to the closed beta: for the chat that asks, and for the admin who answers. */
export const REQUEST_TEXT = Object.freeze({
  sent: (text) =>
    [
      'Request sent. Watch tells this chat when it is answered.',
      text
        ? `It says: ${escapeHtml(text)}`
        : 'To say which team or protocol you work with, send /request with its name, such as /request Example DAO. That helps to answer it.',
      'The admin of Watch sees that text and the kind of this chat, not your name. A request is deleted once it is answered, or after 30 days.',
    ].join('\n'),
  noted: (text) => `Added to your request: ${escapeHtml(text)}`,
  waiting: ({ since, text }) =>
    [
      `This chat asked for access on ${day(since)}, and the request waits for an answer.`,
      ...(text ? [`It says: ${escapeHtml(text)}`] : ['To say which team or protocol you work with, send /request with its name.']),
    ].join('\n'),
  hasAccess: () => 'This chat has access already. Send /follow for the protocols it can follow, or /watch &lt;address&gt; for one address.',
  full: () => 'Many requests wait for an answer, so Watch takes no new one now. Try again in a few days.',
  /** protocol: the listed protocol the request named, or null. */
  approved: (protocol = null) =>
    [
      '<b>This chat has access to Qanary Watch</b>',
      ...(protocol ? [`Send ${code(`/follow ${protocol.slug}`)} to follow the ${num(protocol.addresses.length)} listed addresses of ${escapeHtml(protocol.name)}.`] : []),
      'Send /follow for the protocols this chat can follow, or /watch &lt;address&gt; for one address. /help says what Watch reads and keeps.',
    ].join('\n'),
  declined: () => 'Watch cannot give this chat access to the closed beta now. Its request is deleted; it can send a new one later.',
  unknown: (no) => (no === null ? 'Send /approve or /decline with the number of a request. /requests shows those that wait.' : `No request with the number ${num(no)} waits. /requests shows those that do.`),
  answered: (no, approve) => `Request ${num(no)} ${approve ? 'approved' : 'declined'}. Watch tells the chat.`,
  list: ({ requests, total }) =>
    total === 0
      ? 'No request for access waits.'
      : [
          `<b>Requests for access: ${num(total)}</b>`,
          ...requests.map((r) => `${num(r.asked_no)}. ${day(r.asked_at)}, ${chatKind(r.type)}: ${r.asked_for ? escapeHtml(r.asked_for) : 'no text'}. ${answers(r.asked_no)}`),
          ...(total > requests.length ? [`${num(total - requests.length)} more, shown once these are answered.`] : []),
        ].join('\n'),
});

/** How many addresses a weekly summary names. */
const WEEKLY_ADDRESSES = 20;

/**
 * The weekly summary of a chat. { from, to } (ms): the days of the week; addresses: how many the chat follows; changes:
 * [{ subject, type, n }], what Watch recorded at them in that week after the chat began to follow them.
 */
export function weeklySummary({ from, to, addresses, changes }) {
  const bySubject = new Map();
  for (const c of changes) bySubject.set(c.subject, [...(bySubject.get(c.subject) ?? []), c.n > 1 ? `${TITLES[c.type] ?? 'Changed'} (${num(c.n)} times)` : (TITLES[c.type] ?? 'Changed')]);
  const total = changes.reduce((s, c) => s + c.n, 0);
  const shown = [...bySubject].slice(0, WEEKLY_ADDRESSES);
  const left = bySubject.size - shown.length;
  return [
    `<b>Your week with Qanary Watch: ${day(from)} to ${day(to)}</b>`,
    `This chat follows ${addresses === 1 ? '1 address' : `${num(addresses)} addresses`}.`,
    ...(total === 0
      ? ['Watch found no change in that week, at what the chat follows or at the multisigs behind it.']
      : [
          `Watch found ${total === 1 ? '1 change' : `${num(total)} changes`} at ${bySubject.size === 1 ? '1 address' : `${num(bySubject.size)} addresses`}:`,
          ...shown.map(([subject, what]) => `${code(subject)}: ${what.join(', ')} ${VERIFIED}`),
          ...(left > 0 ? [`and ${num(left)} more.`] : []),
        ]),
    'An address counts from when the chat began to follow it, and a change that is undone between two reads is not seen. /list shows the addresses, /weekly off stops this summary.',
  ].join('\n');
}

/** Counts by week as /stats shows them. */
const weekText = (c = {}) => `${num(c.asked ?? 0)} asked, ${num(c.approved ?? 0)} approved, ${num(c.declined ?? 0)} declined; ${num(c.alerts ?? 0)} alert messages`;

/** /stats for the admin. snapshot: store.statsSnapshot(); extras: { inviteLink, limits }. */
export function statsReply(snapshot, { inviteLink = null, limits = {} } = {}) {
  const m = snapshot.meta ?? {};
  const kinds = ['program', 'program_v4', 'mint', 'squads_v4', 'squads_v3', 'coral_multisig', 'stake_pool', 'wallet'].map((k) => `${k} ${snapshot.subjects?.[k] ?? 0}`).join(', ');
  const total = Object.values(snapshot.subjects ?? {}).reduce((s, n) => s + n, 0);
  const use = snapshot.use ?? {};
  const lines = [
    '<b>Watch stats</b>',
    `Use: ${num(use.following ?? 0)} chats follow an address, ${num(use.kept ?? 0)} of them for a week or longer; ${num(use.quiet ?? 0)} turned the weekly summary off`,
    `Access: ${num(use.waiting ?? 0)} requests wait (/requests)`,
    `This week: ${weekText(use.thisWeek)}`,
    `Last week: ${weekText(use.lastWeek)}`,
    `Subjects: ${total} (${kinds}); counts head ${escapeHtml(m.count_head ?? '0')}, full ${escapeHtml(m.count_full ?? '0')}, wallets ${escapeHtml(m.count_wallets ?? '0')}`,
    `Stride: ${escapeHtml(m.stride ?? 'not recorded yet')}; calls per tick: ${escapeHtml(m.calls_per_tick ?? 'not recorded yet')} (cap ${limits.maxPollCalls ?? '?'})`,
    `RPC: mode ${escapeHtml(m.rpc_mode ?? 'not recorded yet')}; Helius credits today ${escapeHtml(m.rpc_credits ?? '0')} of ${limits.dailyCreditCap ?? '?'}${m.backoff_until ? `; backoff until ${escapeHtml(new Date(Number(m.backoff_until)).toISOString())}` : ''}`,
    `Chats: ${snapshot.chats} (${snapshot.betaChats} have access); watches: ${snapshot.watches} (${snapshot.canaryWatches} on the canary); protocol follows: ${snapshot.follows}`,
    `Outbox: ${snapshot.outbox} queued${snapshot.outboxOldest ? `, oldest from ${escapeHtml(new Date(snapshot.outboxOldest).toISOString())}` : ''}`,
    `Controllers: ${Object.entries(snapshot.controllers ?? {}).map(([k, n]) => `${escapeHtml(k)} ${n}`).join(', ') || 'none'}`,
    `Onboarding today: ${escapeHtml(m.onboard_count ?? '0')} of ${limits.onboardingPerDay ?? '?'}`,
    `Gate: ${m.open === '1' ? 'open' : 'closed beta'}; ${m.paused === '1' ? 'paused' : 'running'}`,
    `Last error: ${escapeHtml(m.last_error ?? 'none')}`,
  ];
  if (inviteLink) lines.push(`Invite: ${escapeHtml(inviteLink)}`);
  else lines.push('Invite: the bot username is not known yet (getMe runs with the next tick).');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Admin notices

const NOT_READ_REASON = Object.freeze({
  undecodable: 'the account did not decode with the layout Watch reads',
  authority_appeared: 'an authority appeared where there was none, which no instruction can do',
});
const NOTICE_KIND = Object.freeze({
  program: 'Program',
  program_v4: 'Loader-v4 program',
  mint: 'Mint',
  squads_v4: 'Squads v4 multisig',
  squads_v3: 'Squads v3 multisig',
  coral_multisig: 'Coral multisig',
  stake_pool: 'Stake pool',
  wallet: 'Account',
});
const NOT_READ_TITLE = Object.freeze({ undecodable: 'A read did not decode', authority_appeared: 'A read showed a change no instruction can make' });

/**
 * A notice for the admin chat. notice: { code, ... }:
 * - not_read: { subject, kind, reason: 'undecodable' | 'authority_appeared' } (detectors: no alert was sent);
 * - rpc_cap: { used, cap }; rpc_backoff: { until } (ms); rpc_refused: { status, until } (rpc.mjs: mainnet reads
 *   moved to the public RPCs);
 * - canary_read_failed: { cluster, failures, status } (the canary read failed that many times in a row; status: the
 *   HTTP status of the last answer, null when there was none);
 * - canary_daily_held: { cluster, status, date } (today's channel line was not posted: the status is not alive, the
 *   two providers did not agree on it ('unconfirmed'), or there is no second provider ('no_second_provider'));
 * - webhook_drift: { url, updates } (index.mjs: the daily getWebhookInfo check found a webhook URL other than
 *   WEBHOOK_URL, or other update kinds; Watch registers the webhook again);
 * - webhook_error: { at (ms), message, pending } (getWebhookInfo reported a delivery error in the last 24 h);
 * - access_request: { no, type, text } (a chat sent /request, or added its text to it);
 * - new_signer: { subject, key, slot, controller, more } (poll.mjs: a member that no Ed25519 key signs for joined a followed
 *   multisig, and it is an account of a reviewed post-quantum account program or nothing Watch can name; more: how many
 *   other such members joined with it).
 */
export function adminNotice(notice, links) {
  switch (notice.code) {
    case 'not_read':
      return [
        `<b>${NOT_READ_TITLE[notice.reason] ?? NOT_READ_TITLE.undecodable}</b>`,
        `${escapeHtml(NOTICE_KIND[notice.kind] ?? 'Address')} ${code(notice.subject)}: ${NOT_READ_REASON[notice.reason] ?? NOT_READ_REASON.undecodable} (${EVIDENCE_TEXT.not_read}).`,
        'Watch sent no alert and shows "not read" in /list until a read decodes again; that read is compared with the state before.',
        scanLine(notice.subject, links),
      ].join('\n');
    case 'new_signer': {
      const { controller: c } = notice;
      const pq = c.type === 'pq_account';
      return [
        `<b>${pq ? 'A multisig got a post-quantum key' : 'A multisig got a signer to look at'}</b>`,
        `Multisig ${code(notice.subject)}`,
        `Added: ${code(notice.key)}, ${pq ? pqAccountText(c) : 'which no Ed25519 key signs for directly'} ${VERIFIED}`,
        ...(pq ? [] : [`Its account: ${c.owner ? `owned by program ${code(c.owner)}` : 'none'} ${VERIFIED}. Whether a post-quantum key signs for it is ${EVIDENCE_TEXT.not_identified}: docs/pq-migration.md lists what a review has to settle.`]),
        ...(notice.more ? [`${countText(notice.more, 'more new member', 'more new members')} that no Ed25519 key signs for directly ${VERIFIED}`] : []),
        readLine(notice.slot),
        scanLine(notice.more ? notice.subject : notice.key, links),
      ].join('\n');
    }
    case 'access_request':
      return [
        `<b>Request for access ${num(notice.no)}</b>`,
        `From ${chatKind(notice.type)}: ${notice.text ? escapeHtml(notice.text) : 'no text yet'}`,
        `Answer with ${answers(notice.no)}. /requests shows all that wait.`,
      ].join('\n');
    case 'rpc_cap':
      return [
        '<b>Helius credit cap reached</b>',
        `Watch counted ${num(notice.used ?? '?')} of ${num(notice.cap ?? '?')} Helius credits today (UTC). Mainnet reads go to the public RPCs until 00:00 UTC, and the stride doubles.`,
      ].join('\n');
    case 'rpc_backoff':
      return [
        '<b>Helius rate limit</b>',
        `Helius answered with a rate limit (429 or -32005). Mainnet reads go to the public RPCs until ${escapeHtml(new Date(Number(notice.until ?? 0)).toISOString())}, and the stride doubles.`,
      ].join('\n');
    case 'rpc_refused':
      return [
        '<b>Helius refused the key</b>',
        `Helius answered HTTP ${num(notice.status ?? '?')}: the key was revoked or rotated, restricted to other domains, or the account is suspended. Mainnet reads go to the public RPCs until ${escapeHtml(new Date(Number(notice.until ?? 0)).toISOString())}, and the stride doubles; Watch then tries Helius again. Check HELIUS_API_KEY.`,
      ].join('\n');
    case 'canary_read_failed': {
      const cluster = notice.cluster ?? 'devnet';
      return [
        `<b>Canary (${escapeHtml(cluster)}): reads failing</b>`,
        `The canary read failed ${num(notice.failures)} times in a row (${EVIDENCE_TEXT.not_read})${notice.status ? `; the last answer was HTTP ${num(notice.status)}` : ''}. Nothing was sent to subscribers; Watch keeps reading every minute.`,
        ...canaryFooter(cluster, links, explorerUrl('address', CANARY.account, cluster, links)),
      ].join('\n');
    }
    case 'canary_daily_held': {
      const cluster = notice.cluster ?? 'devnet';
      const why =
        notice.status === 'unconfirmed'
          ? 'the two providers did not agree on the status'
          : notice.status === 'no_second_provider'
            ? 'there is no second provider to confirm the status (HELIUS_API_KEY is not set)'
            : `the status is ${escapeHtml(notice.status)}`;
      return [
        `<b>Canary (${escapeHtml(cluster)}): channel line held for ${escapeHtml(notice.date)}</b>`,
        `Watch did not post today's status line to the channel, because ${why}. Runbook section 4 says what may be posted, and by hand.`,
        ...canaryFooter(cluster, links, explorerUrl('address', CANARY.account, cluster, links)),
      ].join('\n');
    }
    case 'webhook_drift': {
      const what = [notice.url ? 'a webhook URL other than WEBHOOK_URL' : null, notice.updates ? 'update kinds other than message and my_chat_member' : null].filter(Boolean).join(' and ');
      return [
        '<b>Telegram webhook registered again</b>',
        `The daily getWebhookInfo check showed ${what || 'a webhook other than the one Watch set'}. Watch sets the webhook again with WEBHOOK_URL and the secret derived from the bot token.`,
        'If nobody here changed it, the bot token may have leaked: revoke it in BotFather and set the new one as TELEGRAM_BOT_TOKEN.',
      ].join('\n');
    }
    case 'webhook_error':
      return [
        '<b>Telegram reports webhook delivery errors</b>',
        `getWebhookInfo: last error at ${escapeHtml(new Date(Number(notice.at ?? 0)).toISOString())}: ${escapeHtml(notice.message ?? 'no description')}; ${num(notice.pending ?? 0)} updates waiting.`,
      ].join('\n');
    default:
      throw new TypeError(`no template for notice ${notice.code}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Digests

/** Cuts a line longer than `limit` into pieces without tags (they could not be kept balanced) and without
 *  splitting an HTML entity. */
function hardSplit(line, limit) {
  const plain = line.replace(/<[^>]*>/g, '');
  const pieces = [];
  let rest = plain;
  while (rest.length > limit) {
    let cut = limit;
    const amp = rest.lastIndexOf('&', cut - 1);
    if (amp !== -1 && amp > cut - 8 && rest.indexOf(';', amp) >= cut) cut = amp;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/**
 * Packs messages (or lines) into as few texts of at most `limit` characters as it can: blocks are joined with a
 * blank line, a block too long for one text is split at its line breaks, and a single line too long for one text
 * is cut. The first line of a block, its title, goes with the second one, so no text ends with a title. Tags never span
 * a line, so every text is valid HTML.
 */
export function digest(blocks, limit = MAX_MESSAGE) {
  const out = [];
  let current = '';
  const add = (piece, separator) => {
    if (!current) current = piece;
    else if (current.length + separator.length + piece.length <= limit) current += separator + piece;
    else {
      out.push(current);
      current = piece;
    }
  };
  for (const block of blocks) {
    if (block.length <= limit) {
      add(block, '\n\n');
      continue;
    }
    const lines = block.split('\n');
    const title = `${lines[0]}\n${lines[1]}`;
    if (lines.length > 1 && title.length <= limit) lines.splice(0, 2, title);
    let separator = '\n\n';
    for (const line of lines) {
      for (const piece of line.length <= limit ? [line] : hardSplit(line, limit)) {
        add(piece, separator);
        separator = '\n';
      }
    }
  }
  if (current) out.push(current);
  return out;
}
