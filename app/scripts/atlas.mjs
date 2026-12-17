// Builds the data of the Atlas page from two runs of the readiness census: which programs each listed protocol uses, who
// can upgrade them, and how many signer keys sit on more than one of the multisigs behind them.
// Run from app/:  node scripts/atlas.mjs --inputs ../docs/readiness/inputs-2026-12.json --results <now.json> --before <earlier.json>
//
// --inputs   the census list: protocols, their programs and the role of each program
// --results  the output of readiness.mjs for that list, the read the page shows
// --before   an earlier output of readiness.mjs for the same list, to say what changed since
//
// It writes two files:
//   src/data/atlas.json        protocols, programs, the multisigs and governance accounts ("groups") that control the
//                              programs, and totals. Signer keys are counted and never listed: the file holds no
//                              address of a multisig member, but a fingerprint of each multisig's set of signers.
//   src/data/controllers.json  program-derived authority → the controller account it derives from, for every derived
//                              authority in the results (programs, mints and stake pools), and for those that only the
//                              earlier results or the file itself still had, while the account derives them as read now:
//                              an authority that left the listed programs can control others. No names. Scan takes the
//                              file as a hint on where to look.
//
// The results hold member counts and no member keys, so the script reads every controller account again (finalized, public
// RPC, read-only) and keeps the keys in memory to count the overlaps. It writes nothing when an account no longer
// derives the authority, or when a multisig's threshold, members, time lock or config authority differ from the
// results: readiness.mjs then has to run again. The date of each program's last deploy slot comes from getBlockTime.
//
// Run pq-migration.mjs after it: src/data/pq.json, the data of /qday, describes the same list and is tied to this read.
//
// Limits:
//   - Programs and authorities are compared between the two reads. The earlier results hold no signer keys, so whether the
//     signers of a multisig changed is read from its transactions since then: atlas-signers.mjs says how. That can take a
//     request per transaction, on a public RPC a minute for about ten, and can end in "not determined".
//   - The last deploy slot is the one in the ProgramData account. Extending that account writes it too, so a new slot
//     does not prove that the code changed.
//   - A signer key is any member of a multisig, with or without the permission to vote.
//   - A multisig counts for the protocols that run one of its programs. Who holds its keys is not known from that.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { controllerOfAccount, signsAs } from '../src/lib/authority/classify.mjs';
import { GOVERNANCE_PROGRAMS, STAKE_POOL_PROGRAMS } from '../src/lib/authority/constants.mjs';
import { derivedIndexFinder, isAddress } from '../src/lib/authority/keys.mjs';
import { createReaders, createRpc, RpcError } from '../src/lib/authority/rpc.mjs';
import { signerFingerprint } from '../src/lib/signerFingerprint.ts';
import { signerChanges } from './atlas-signers.mjs';

const ATLAS_OUT = new URL('../src/data/atlas.json', import.meta.url);
const CONTROLLERS_OUT = new URL('../src/data/controllers.json', import.meta.url);

const PUBLICNODE = 'https://solana-rpc.publicnode.com';
/** Keeps transactions and block times back to the start of the chain; publicnode keeps about two days. */
export const MAINNET_BETA = 'https://api.mainnet-beta.solana.com';
/** Accounts per getMultipleAccounts call. */
const BATCH = 10;
/** JSON-RPC errors that say the node has no block at a slot: not available, skipped or cleaned up. */
const NO_BLOCK_CODES = new Set([-32001, -32004, -32007, -32009]);

/** Labels written by hand, where the role's text before its first colon is long, unclear on its own, or written from
 *  the side of a protocol that uses the program. */
export const LABELS = Object.freeze({
  SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy: 'SPL Stake Pool program',
  '5ocnV1qiCgaQR8Jb8xWnVbApfaygJ8tNoZfgPwsgx9kx': 'S Controller program (Infinity, INF)',
  JUPUSDecMzAVgztLe6eGhwUBj1Pn3j9WAXwmtHmfbRr: 'JupUSD mint and redeem program',
  jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9: 'Jupiter Lend Earn program, Jupiter Market',
  jup6QF1sNDGpkkcu6F4qaFHcRBmnSS1VgyB4uFbBvNS: 'Jupiter Lend Liquidity program, Bitwise x Ethena / Sentora deployment',
  jupZ4m2GqUCJ5iueMfzQf8khFfH31d4XAQt3RzCT9Vd: 'Jupiter Lend AMM program (Smart Vaults)',
  MERLuDFBMmsHnsBPZw2sDQZHvXFMwp8EdjudcU2HKky: 'Mercurial Stable Swap program (legacy stable pools)',
  SMRTzfY6DfH5ik3TKiyLFfXexV8uSG3d2UksSCYdunG: 'Squads Smart Account program',
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf: 'Squads v4 multisig program',
  wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb: 'Wormhole Token Bridge program (WTT)',
});

/** Notes written by hand, by slug: what a reader of the entry has to know that the list does not say. `program`: an
 *  address the note is about, or null; it must not be one the list has.
 *  Drift, read on 16 December 2026: the program vELoC1… was first deployed on 2 July 2026, its code names its source
 *  programs/velocity, and its upgrade authority is the one of the Drift v2 program. It had 1,000 transactions in 8
 *  minutes; the latest 1,000 of Drift v2 took three days, and all of them failed. Source for the relaunch and the pause:
 *  https://docs.velocity.exchange/developers/migrate-from-drift. Velocity is on the list since December; that it is closing:
 *  https://velocity.exchange/blog/velocity-wind-down-faq, 14 December 2026.
 *  LayerZero, Pacifica, Project 0 and Serum, read on 17 December 2026: the sources stand in the notes of their entries in
 *  docs/readiness/inputs-2026-12.json, and for OpenBook in github.com/openbook-dex/program. */
export const NOTES = Object.freeze({
  drift: {
    text: "Drift's exchange was relaunched as Velocity, a separate program with the same upgrade authority as the Drift v2 program, which its team says is paused. Velocity is closing: its team says that the app goes offline on 31 December 2026 and that remaining balances go back to users by 7 January 2027.",
    program: null,
  },
  layerzero: {
    text: 'Most tokens locked for transfers over LayerZero sit in programs that the token issuers deployed themselves. Those programs are not listed.',
    program: null,
  },
  pacifica: {
    text: "Pacifica's docs say that the bulk of user funds sits in a cold vault behind a multisig, and name Squads. This page shows who can upgrade the programs, not who signs for that vault.",
    program: null,
  },
  'project-0': {
    text: 'marginfi is now Project 0. Both names stand for the same lending program.',
    program: null,
  },
  serum: {
    text: 'OpenBook, an exchange built from the same code, runs as a program of its own and is not listed here.',
    program: 'srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX',
  },
});

/** Sorts by code unit, so the order does not depend on the machine's locale. */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sortedBy = (list, key) => [...list].sort((a, b) => byText(key(a), key(b)));

function fail(message) {
  throw new Error(message);
}

// ---------------------------------------------------------------------------------------------------------------
// The census list

/** The protocols of the list, in alphabetical order whatever their case. The slug is the entry's own or DefiLlama's, with anything but
 *  a-z, 0-9 and hyphens turned into a hyphen, so it can be an element id and a link fragment. */
export function protocolsOf(inputs, notes = NOTES) {
  const links = (list, relation) => (list ?? []).map(({ id }) => ({ id, relation }));
  const protocols = inputs.programs.map((p) => ({
    name: p.protocol,
    slug: (p.slug ?? p.defillama_slug).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    category: p.category,
    programs: [...links(p.program_ids, 'own'), ...links(p.uses_programs, 'uses')],
  })).map((p) => ({ ...p, note: notes[p.slug] ?? null }));
  const listed = new Set(protocols.flatMap((p) => p.programs.map((x) => x.id)));
  for (const p of protocols) {
    if (new Set(p.programs.map((x) => x.id)).size !== p.programs.length) fail(`${p.name} lists a program twice`);
    if (listed.has(p.note?.program)) fail(`the note on ${p.name} is out of date: the list has ${p.note.program}`);
  }
  if (new Set(protocols.map((p) => p.slug)).size !== protocols.length) fail('two protocols have the same slug');
  return sortedBy(protocols, (p) => `${p.name.toLowerCase()}\n${p.name}`);
}

/** Program id → a short label: the hand-written one, or the role's text before its first colon. The role comes from
 *  the protocol that runs the program when the list has one. */
export function labelsOf(inputs, overrides = LABELS) {
  const roles = new Map();
  for (const list of ['program_ids', 'uses_programs']) {
    for (const p of inputs.programs) for (const { id, role } of p[list] ?? []) if (!roles.has(id)) roles.set(id, role);
  }
  return new Map([...roles].map(([id, role]) => [id, overrides[id] ?? role.split(':')[0].trim()]));
}

// ---------------------------------------------------------------------------------------------------------------
// Who controls a program

/** The controller account of a census controller: a multisig, a governance account or a stake pool, else null. */
const accountOf = (controller) => controller?.multisig ?? controller?.governance ?? controller?.pool ?? null;

/** Who signs for a config authority, from the controller the census found behind its address; null when it found none. */
function configControl(config) {
  if (config?.controller?.verified !== true) return null;
  return config.controller.governance ? 'governance' : config.controller.multisig ? 'multisig' : null;
}

const NO_COUNTS = Object.freeze({ threshold: null, voters: null, members: null, time_lock_seconds: null, config_authority_kind: null });

/**
 * A census upgrade authority ({ class, address, controller }) as the page's `control`:
 * - kind: 'squads_v4' | 'squads_v3' | 'coral' | 'governance' (an SPL Governance account or its treasury) | 'program' (a
 *   program-derived address another program signs for) | 'key' (one Ed25519 key) | 'none' (nobody can upgrade it);
 * - group: the multisig or governance account, null for the other kinds;
 * - controller_program: the program that signs for a 'program' authority, null for the other kinds;
 * - threshold, voters, members: `threshold` of `voters` must approve; every Squads v3 and Coral member can vote. Null
 *   when the kind has none or they are not known;
 * - time_lock_seconds: 0 is a Squads v4 multisig without a time lock. Null for Squads v3 and Coral, which have no time
 *   lock, for a governance or a program, where it was not determined, and for 'key' and 'none';
 * - config_authority_kind: the key kind of an address that can change a Squads v4 multisig on its own, null without one;
 * - config_authority_control: who signs for a config authority that is a program-derived address: 'governance' or
 *   'multisig', when it derives from that account. Null when that was not determined, and for the other kinds;
 * - evidence: 'derived' (the authority derives from the controller account), 'inferred' (from the transactions it signed),
 *   or null for 'key' and 'none', where the program's own account holds the whole answer.
 * Throws on a class it has no kind for, such as an authority nobody identified.
 */
export function controlOf({ class: cls, controller }) {
  const of = (kind, fields) => ({ kind, group: null, controller_program: null, ...NO_COUNTS, config_authority_control: null, evidence: null, ...fields });
  if (cls === 'none') return of('none');
  if (cls === 'single_key') return of('key');
  const derived = controller?.verified === true;
  const multisig = (kind) => {
    if (!derived) fail(`multisig ${controller?.multisig} is not verified in the results`);
    const { threshold, members, voters = members, time_lock_seconds: timeLock, config_authority: config } = controller;
    if (config?.controller?.multisig === controller.multisig) fail(`the config authority of ${controller.multisig} is its own vault: the page has no words for that yet`);
    return of(kind, {
      group: controller.multisig, threshold, voters, members, time_lock_seconds: timeLock ?? null,
      config_authority_kind: config?.kind ?? null, config_authority_control: configControl(config), evidence: 'derived',
    });
  };
  if (cls === 'squads_v4' || cls === 'squads_v3') return multisig(cls);
  if (cls === 'pda_other' && controller?.multisig) return multisig('coral');
  if (cls === 'spl_governance' && derived) return of('governance', { group: controller.governance, evidence: 'derived' });
  if (cls === 'pda_other' && controller?.program && !derived) return of('program', { controller_program: controller.program, evidence: 'inferred' });
  return fail(`no kind of control for class ${cls}`);
}

/** The counts of a controller read now (facts from controllerOfAccount) in the fields of `control`. */
export function countsOf(facts) {
  if (!Array.isArray(facts?.members)) return { ...NO_COUNTS };
  return {
    threshold: facts.threshold,
    voters: facts.members.filter((m) => m.vote).length,
    members: facts.members.length,
    time_lock_seconds: facts.timeLockSeconds ?? null,
    config_authority_kind: facts.configAuthority?.kind ?? null,
  };
}
const COUNTS = Object.keys(NO_COUNTS);
const sameCounts = (a, b) => COUNTS.every((k) => a[k] === b[k]);
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** Multisig → its counts, for every multisig that controls a program in a census output. */
export function countsByGroup(results) {
  const controls = results.programs.map((p) => controlOf(p.upgrade_authority)).filter((c) => c.members !== null);
  return new Map(controls.map((c) => [c.group, pick(c, COUNTS)]));
}

// ---------------------------------------------------------------------------------------------------------------
// Derived authorities, and the controller accounts read again

/** Every authority in a census output that derives from a controller account, as Map(authority → { account, program }):
 *  upgrade, mint, freeze and extension authorities, config authorities, and the upgrade authorities of controller
 *  programs. Inferred controllers are left out. */
export function derivedAuthorities(results) {
  const found = new Map();
  const visit = (node) => {
    if (node === null || typeof node !== 'object') return;
    const { controller } = node;
    // A program row and a controller's own program_upgrade both have `upgrade_authority`: an object in the row, a plain
    // address in program_upgrade.
    const authority = node.address ?? node.upgrade_authority;
    const account = accountOf(controller);
    if (typeof authority === 'string' && account && controller.verified === true && controller.evidence === 'derived') {
      const known = found.get(authority);
      if (known && known.account !== account) fail(`${authority} derives from two accounts in the results: ${known.account} and ${account}`);
      found.set(authority, { account, program: controller.program });
    }
    Object.values(node).forEach(visit);
  };
  visit(results.programs);
  visit(results.mints);
  return new Map(sortedBy(found, ([authority]) => authority));
}

/** Decodes the controller accounts just read (`accounts`: Map(address → { owner, bytes } or null)) and checks that each
 *  authority in `derived` still derives from its account. Returns Map(account → facts); throws on any that does not. */
export async function confirmControllers(derived, accounts) {
  const findIndex = derivedIndexFinder({ maxIndex: 255 });
  const facts = new Map();
  for (const [authority, { account, program }] of derived) {
    // The results may hold forks: a governance or stake pool program outside the engine's own lists.
    const lists = { governancePrograms: new Set([...GOVERNANCE_PROGRAMS, program]), stakePoolPrograms: new Set([...STAKE_POOL_PROGRAMS, program]) };
    if (!facts.has(account)) facts.set(account, controllerOfAccount(account, accounts.get(account), lists));
    const how = await signsAs(facts.get(account), authority, { findIndex });
    if (!how) fail(`${authority} does not derive from ${account} as read now: run readiness.mjs again`);
  }
  return facts;
}

/** The entries of `listed`, Map(authority → controller account) from an earlier read, whose account as read now still
 *  derives the authority, in the shape of derivedAuthorities. One that is closed or changed is left out, not refused:
 *  atlas.json does not rest on it. */
export async function stillDerived(listed, accounts) {
  const kept = new Map();
  for (const [authority, account] of listed) {
    const entry = [authority, { account, program: accounts.get(account)?.owner ?? null }];
    if (await confirmControllers(new Map([entry]), accounts).then(() => true, () => false)) kept.set(...entry);
  }
  return kept;
}

// ---------------------------------------------------------------------------------------------------------------
// Signer keys in common

/**
 * Counts over `groups`, Map(group address → its members [{ address, kind }]); no key leaves this function. `teams`:
 * Map(group → the protocols it acts for); a group without an entry counts as a team of its own.
 * - shared: Map(group → [{ group, keys }]), the other groups it has keys in common with and how many, most first;
 * - ed25519: Map(group → how many of its distinct keys are Ed25519 keys);
 * - spread: [{ groups, keys, within_one_protocol }], how many distinct keys sit on exactly that many groups, and for how
 *   many of them all those groups act for one protocol;
 * - keys, ed25519Keys: distinct keys over all groups, and how many of them are Ed25519 keys.
 */
export function signerOverlap(groups, teams = new Map()) {
  const groupsOfKey = new Map();
  const isEd25519 = new Map();
  for (const [group, members] of groups) {
    for (const { address, kind } of members) {
      if (!groupsOfKey.has(address)) groupsOfKey.set(address, new Set());
      groupsOfKey.get(address).add(group);
      isEd25519.set(address, kind === 'single_key');
    }
  }
  const inCommon = new Map([...groups.keys()].map((group) => [group, new Map()]));
  const ed25519 = new Map([...groups.keys()].map((group) => [group, 0]));
  const teamsOf = (group) => teams.get(group) ?? [group];
  const spread = new Map();
  for (const [key, holders] of groupsOfKey) {
    const [first, ...others] = [...holders].map(teamsOf);
    const within = first.some((team) => others.every((t) => t.includes(team)));
    const { keys, within_one_protocol: w } = spread.get(holders.size) ?? { keys: 0, within_one_protocol: 0 };
    spread.set(holders.size, { keys: keys + 1, within_one_protocol: w + (within ? 1 : 0) });
    for (const a of holders) {
      if (isEd25519.get(key)) ed25519.set(a, ed25519.get(a) + 1);
      for (const b of holders) if (a !== b) inCommon.get(a).set(b, (inCommon.get(a).get(b) ?? 0) + 1);
    }
  }
  return {
    shared: new Map([...inCommon].map(([group, others]) => [group, [...others].map(([other, keys]) => ({ group: other, keys })).sort((a, b) => b.keys - a.keys || byText(a.group, b.group))])),
    ed25519,
    spread: [...spread].map(([on, counts]) => ({ groups: on, ...counts })).sort((a, b) => a.groups - b.groups),
    keys: groupsOfKey.size,
    ed25519Keys: [...isEd25519.values()].filter(Boolean).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The file

/**
 * The content of atlas.json. `facts`: Map(controller account → controllerOfAccount of the account read now);
 * `membersSlot`: the lowest slot of those reads; `deployDates`: Map(slot → 'YYYY-MM-DD' or null); `signers`: Map(group →
 * signerChanges since the earlier read). Rejects when the inputs, the results and the accounts disagree.
 */
export async function buildAtlas({ inputs, results, before, facts, membersSlot, deployDates, signers }) {
  if (!(before.slot < results.slot)) fail('the earlier results are not older than the results');
  const protocols = protocolsOf(inputs);
  const labels = labelsOf(inputs);
  const rows = new Map(results.programs.map((p) => [p.program_id, p]));
  const rowsBefore = new Map(before.programs.map((p) => [p.program_id, p]));
  for (const id of labels.keys()) if (!rows.has(id)) fail(`the results have no row for program ${id}`);
  for (const id of rows.keys()) if (!labels.has(id)) fail(`program ${id} of the results is not in the inputs`);

  const programs = [...labels.keys()].sort(byText).map((id) => {
    const row = rows.get(id);
    const old = rowsBefore.get(id);
    const { address } = row.upgrade_authority;
    const authorityBefore = old?.upgrade_authority.address ?? null;
    return {
      id,
      label: labels.get(id),
      authority: address,
      control: controlOf(row.upgrade_authority),
      last_deploy_slot: row.last_deploy_slot,
      last_deploy_date: row.last_deploy_slot === null ? null : deployDates.get(row.last_deploy_slot) ?? null,
      // null when the earlier results do not have the program.
      changes: old
        ? {
            redeployed: old.last_deploy_slot !== row.last_deploy_slot,
            authority: authorityBefore === address ? null : { before: authorityBefore, control: controlOf(old.upgrade_authority) },
          }
        : null,
    };
  });

  const controlled = new Map();
  for (const p of programs) if (p.control.group) controlled.set(p.control.group, [...(controlled.get(p.control.group) ?? []), p]);
  const earlier = countsByGroup(before);
  for (const [group, [{ id, control }]] of controlled) {
    const read = facts.get(group) ?? fail(`controller account ${group} was not read`);
    if (read.type !== control.kind) fail(`${group} is ${read.type} as read now and ${control.kind} in the results`);
    // The address too: the results say who signs for the config authority they read, not for another one.
    const config = rows.get(id).upgrade_authority.controller.config_authority?.address ?? null;
    if (!sameCounts(countsOf(read), control) || config !== (read.configAuthority?.address ?? null)) fail(`${group} changed since the results were read: run readiness.mjs again`);
  }
  // A multisig acts for the protocols that run one of its programs. One that no listed protocol runs counts for itself.
  const runners = (list) => protocols.filter((p) => p.programs.some((x) => x.relation === 'own' && list.some(({ id }) => id === x.id))).map((p) => p.slug);
  const teams = new Map([...controlled].map(([group, list]) => [group, runners(list)]).filter(([, slugs]) => slugs.length > 0));
  const overlap = signerOverlap(new Map([...controlled.keys()].map((group) => [group, facts.get(group).members ?? []])), teams);
  const groups = await Promise.all([...controlled.keys()].sort(byText).map(async (address) => {
    const [{ control }] = controlled.get(address);
    const old = earlier.get(address) ?? null;
    const { changed, added, removed } = (old && signers.get(address)) ?? { changed: null, added: null, removed: null };
    if (added !== null && old.members + added - removed !== control.members) fail(`the signer changes of ${address} do not add up to its members`);
    return {
      address,
      type: control.kind,
      ...pick(control, COUNTS),
      ed25519_keys: control.members === null ? null : overlap.ed25519.get(address),
      // Over the members as read now, the read that `members` was checked against above.
      signer_fingerprint: control.members === null ? null : await signerFingerprint(facts.get(address).members.map((m) => m.address)),
      programs: controlled.get(address).map((p) => p.id),
      shared_keys: overlap.shared.get(address),
      // The same counts in the earlier results; null when it controlled no listed program then, and for a governance.
      before: old,
      // null when that is not determined, or has no earlier read to start from.
      signers_changed: changed ?? (old && old.members !== control.members ? true : null),
      signers_added: added,
      signers_removed: removed,
    };
  }));

  const usedBy = new Map();
  for (const p of protocols) for (const { id } of p.programs) usedBy.set(id, (usedBy.get(id) ?? 0) + 1);
  const count = (list, test) => list.filter(test).length;
  const onSeveral = overlap.spread.filter((s) => s.groups > 1);
  const keysOn = (of) => onSeveral.reduce((n, s) => n + of(s), 0);
  return {
    read_at: results.read_at,
    slot: results.slot,
    before_read_at: before.read_at,
    before_slot: before.slot,
    members_slot: membersSlot,
    totals: {
      protocols: protocols.length,
      programs: programs.length,
      protocols_using_another_teams_program: count(protocols, (p) => p.programs.some((x) => x.relation === 'uses')),
      programs_used_by_several_protocols: count(programs, (p) => usedBy.get(p.id) > 1),
      protocols_on_those_programs: count(protocols, (p) => p.programs.some((x) => usedBy.get(x.id) > 1)),
      groups: groups.length,
      signer_keys: overlap.keys,
      signer_keys_ed25519: overlap.ed25519Keys,
      signer_keys_on_several_groups: keysOn((s) => s.keys),
      signer_keys_across_protocols: keysOn((s) => s.keys - s.within_one_protocol),
      programs_redeployed: count(programs, (p) => p.changes?.redeployed === true),
      programs_with_a_new_authority: count(programs, (p) => p.changes !== null && p.changes.authority !== null),
      groups_with_changed_signers: count(groups, (g) => g.signers_changed === true),
    },
    signer_key_spread: overlap.spread,
    protocols,
    programs,
    groups,
  };
}

/** The content of controllers.json: authority → controller account, in the order of the authorities. */
export const controllersOf = (derived) => Object.fromEntries(sortedBy(derived, ([authority]) => authority).map(([authority, { account }]) => [authority, account]));

/** Throws if a file about to be written holds the address of a multisig member. An address that is itself a program's
 *  upgrade authority is public as such and may stand there. */
export function refuseSignerKeys(text, facts, authorities) {
  for (const { members = [] } of facts.values()) {
    for (const { address } of members) if (!authorities.has(address) && text.includes(address)) fail('a file would hold the address of a multisig member');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Reads

/** The accounts at `addresses`, in full: { accounts: Map(address → account or null), slot: the lowest slot read at }. */
export async function readAccounts(readers, addresses) {
  const accounts = new Map();
  let lowest = Infinity;
  for (let i = 0; i < addresses.length; i += BATCH) {
    const batch = addresses.slice(i, i + BATCH);
    const { slot, accounts: read } = await readers.readMany(batch);
    batch.forEach((a, k) => accounts.set(a, read[k]));
    lowest = Math.min(lowest, slot);
  }
  return { accounts, slot: lowest };
}

/** The UTC date of each slot's block, 'YYYY-MM-DD'; null when the RPC has no block or no time for it. A read that
 *  fails for another reason throws, so a busy RPC does not turn into a missing date. */
export async function readDates(rpc, slots) {
  const dates = new Map();
  for (const slot of slots) {
    let seconds = null;
    try {
      seconds = await rpc.call('getBlockTime', [slot]);
    } catch (e) {
      if (!(e instanceof RpcError) || !NO_BLOCK_CODES.has(e.code)) throw e;
    }
    dates.set(slot, Number.isInteger(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);
  }
  return dates;
}

async function main(argv) {
  const { values: opts } = parseArgs({ args: argv, options: { inputs: { type: 'string' }, results: { type: 'string' }, before: { type: 'string' } } });
  for (const name of ['inputs', 'results', 'before']) if (!opts[name]) fail(`--${name} <file.json> is missing`);
  const [inputs, results, before] = [opts.inputs, opts.results, opts.before].map((path) => JSON.parse(readFileSync(path, 'utf8')));

  const log = (line) => process.stderr.write(`${line}\n`);
  const minGapMs = (url) => (url === MAINNET_BETA ? 400 : 250);
  const derived = derivedAuthorities(results);
  // Controllers of an earlier read that the results no longer have: from the file as it stands and the earlier results.
  const listedBefore = { ...JSON.parse(readFileSync(CONTROLLERS_OUT, 'utf8')), ...controllersOf(derivedAuthorities(before)) };
  const leftOver = new Map(Object.entries(listedBefore).filter(([authority]) => !derived.has(authority)));
  const controllers = [...new Set([...[...derived.values()].map((d) => d.account), ...leftOver.values()])].sort(byText);
  if (![...derived.keys(), ...leftOver.keys(), ...controllers].every(isAddress)) fail('the results hold an authority that is not an address');
  log(`Reading ${controllers.length} controller accounts`);
  const readers = createReaders(createRpc({ endpoints: [PUBLICNODE, MAINNET_BETA], minGapMs, log }));
  const { accounts, slot: membersSlot } = await readAccounts(readers, controllers);
  const facts = await confirmControllers(derived, accounts);
  const listed = new Map([...derived, ...(await stillDerived(leftOver, accounts))]);
  const history = createRpc({ endpoints: [MAINNET_BETA], minGapMs, log });

  const since = { slot: before.slot, seconds: Date.parse(before.read_at) / 1000 };
  const readMany = async (addresses) => (await readers.readMany(addresses)).accounts;
  const earlier = countsByGroup(before);
  const signers = new Map();
  for (const group of countsByGroup(results).keys()) {
    if (!earlier.has(group)) continue;
    const controlledBefore = earlier.get(group).config_authority_kind !== null;
    const changes = await signerChanges({ facts: facts.get(group), account: accounts.get(group), controlledBefore, since, readAccounts: readMany, rpc: history });
    signers.set(group, changes);
    log(`Signers of ${group} since the earlier read: ${changes.changed === null ? 'not determined' : changes.changed ? `changed, ${changes.added ?? '?'} added, ${changes.removed ?? '?'} removed` : 'the same'}`);
  }

  const slots = [...new Set(results.programs.map((p) => p.last_deploy_slot).filter((s) => s !== null))].sort((a, b) => a - b);
  log(`Reading the time of ${slots.length} deploy slots`);
  const deployDates = await readDates(history, slots);

  const atlas = await buildAtlas({ inputs, results, before, facts, membersSlot, deployDates, signers });
  const files = [[ATLAS_OUT, atlas], [CONTROLLERS_OUT, controllersOf(listed)]].map(([url, content]) => [url, `${JSON.stringify(content, null, 1)}\n`]);
  const authorities = new Set(atlas.programs.map((p) => p.authority));
  const listedFacts = await confirmControllers(listed, accounts);
  for (const [, text] of files) refuseSignerKeys(text, listedFacts, authorities);
  for (const [url, text] of files) {
    writeFileSync(url, text);
    console.log(`Wrote ${fileURLToPath(url)}`);
  }
  console.log(`Read ${atlas.read_at} at slot ${atlas.slot}, compared with ${atlas.before_read_at} at slot ${atlas.before_slot}.`);
  console.log(JSON.stringify(atlas.totals, null, 1));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((e) => {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  });
}
