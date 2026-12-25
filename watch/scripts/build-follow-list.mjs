// Writes the list behind /follow: for each protocol of the census list, the programs and stake pools a chat follows with
// it, and the multisigs behind them; and the multisigs of the key tracker, which a chat follows as one more list.
// Usage: node watch/scripts/build-follow-list.mjs   (from anywhere; reads and writes local files alone)
//
// Input:
// - docs/readiness/inputs-2026-12.json: the stake pools of each protocol and the day of the list;
// - app/src/data/atlas.json: the protocols, their programs and who controls each one;
// - app/src/data/controllers.json and watch/data/pools.json (read-pools.mjs): the account behind a program-derived
//   authority of a program or a stake pool;
// - app/src/data/keys.json (keys.mjs): the multisigs of the key tracker.
// Output:
// - watch/src/followList.mjs, which the Worker imports. The ProgramData address of every program and every address a
//   multisig signs with are derived here, so the webhook derives none of them;
// - app/src/data/follow.json: for the site, the counts of each protocol and of the key tracker, and the number of addresses
//   one chat can follow.
//   It holds no address and no name.
//
// A program is on the list when its Atlas entry names something that can change it: a program no key can upgrade is left
// out. /follow reads the authorities again, so an authority that moved since decides by what it is then.
// After a new census, run atlas.mjs and keys.mjs (app/scripts), read-pools.mjs and this; scripts.test.mjs fails while they differ.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOADER_UPGRADEABLE } from '../../app/src/lib/authority/constants.mjs';
import { coralSignerPda } from '../../app/src/lib/authority/coral.mjs';
import { addressBytes, findProgramAddress } from '../../app/src/lib/authority/keys.mjs';
import { v3AuthorityPda, v4VaultPda } from '../../app/src/lib/authority/squads.mjs';
import { DEFAULT_LIMITS } from '../src/config.mjs';
import { POOL_PROGRAMS } from '../src/detectors.mjs';
import { multisigBySigner, V3_AUTHORITIES, VAULTS } from '../src/resolve.mjs';
import { INPUTS, listDay } from './build-protocol-use.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** The files the list is built from, from the repository root. */
export const SOURCES = Object.freeze({ inputs: INPUTS, atlas: 'app/src/data/atlas.json', controllers: 'app/src/data/controllers.json', pools: 'watch/data/pools.json', keys: 'app/src/data/keys.json' });
export const MODULE_OUTPUT = 'watch/src/followList.mjs';
export const APP_OUTPUT = 'app/src/data/follow.json';

const byKey = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)));

/** How /follow names the list of the key tracker (qanary.xyz/keys). */
const TRACKER = Object.freeze({ slug: 'key-tracker', name: 'Key tracker' });

/** One parsed source file. */
export const readSource = (name) => JSON.parse(readFileSync(resolve(REPO, SOURCES[name]), 'utf8'));

/** The stake pools of each protocol of a parsed census list, as a Map from the slug atlas.mjs gives the protocol. */
export function stakePools(inputs) {
  const pools = (p) => (p.uses_programs ?? []).filter((u) => POOL_PROGRAMS.has(u.id)).flatMap((u) => (u.accounts ?? []).map((a) => a.address));
  return new Map(inputs.programs.map((p) => [(p.slug ?? p.defillama_slug).toLowerCase().replace(/[^a-z0-9]+/g, '-'), pools(p).sort()]));
}

const range = (n, from = 0) => Array.from({ length: n }, (_, i) => i + from);
/** The addresses a multisig of each kind signs with that Watch derives, in index order (Squads v4: vaults 0 to 3; Squads v3:
 *  the account itself, then authorities 1 to 4; Coral: its one signer). */
const SIGNERS = Object.freeze({
  squads_v4: (account) => Promise.all(range(VAULTS).map((i) => v4VaultPda(account, i))),
  squads_v3: async (account) => [account, ...(await Promise.all(range(V3_AUTHORITIES, 1).map((i) => v3AuthorityPda(account, i))))],
  coral_multisig: async (account) => [await coralSignerPda(account)],
});
/** The kind of a followed multisig for each type of keys.json. */
const KIND_OF_TYPE = Object.freeze({ squads_v4: 'squads_v4', squads_v3: 'squads_v3', coral: 'coral_multisig' });
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayOf = (iso) => ((d) => `${d.getUTCDate()} ${LONG_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`)(new Date(iso));

/**
 * The multisig at `account`, when `authority` is one of the addresses it signs with (SIGNERS): { kind, signers }. Null when none of
 * them is the authority, as for a governance account. The derivation alone gives the kind.
 */
export async function multisigOf(account, authority) {
  for (const [kind, derive] of Object.entries(SIGNERS)) {
    const signers = await derive(account);
    if (signers.includes(authority)) return { kind, signers };
  }
  return null;
}

/** { date, protocols: { slug: { name, programs, pools } }, tracker: { slug, name, date, multisigs: [address] }, programData:
 *  { program: address }, multisigs: { address: { kind, signers } } } from the parsed sources. `tracker` is the key tracker's
 *  list, with the day its accounts were read. Every multisig the sources know is kept, also one that is behind no
 *  listed address now: an authority that moves to it is then recognised. */
export async function followList({ inputs, atlas, controllers, pools, keys }) {
  const poolsOf = stakePools(inputs);
  const slugs = atlas.protocols.map((p) => p.slug);
  if (slugs.length !== poolsOf.size || !slugs.every((slug) => poolsOf.has(slug))) throw new Error('the census list and the Atlas do not hold the same protocols');
  for (const pool of [...poolsOf.values()].flat()) if (!pools.pools[pool]) throw new Error(`stake pool ${pool} was not read: run node watch/scripts/read-pools.mjs`);

  const followed = new Set(atlas.programs.filter((p) => p.control.kind !== 'none').map((p) => p.id));
  const protocols = [...atlas.protocols]
    .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))
    .map(({ slug, name, programs }) => [slug, { name, programs: programs.map((x) => x.id).filter((id) => followed.has(id)).sort(), pools: poolsOf.get(slug) }]);

  const programData = {};
  for (const id of followed) programData[id] = (await findProgramAddress([addressBytes(id)], LOADER_UPGRADEABLE))[0];

  const multisigs = {};
  for (const [authority, account] of Object.entries({ ...controllers, ...pools.controllers })) {
    const multisig = await multisigOf(account, authority);
    if (multisig) multisigs[account] = multisig;
    else if (Object.hasOwn(pools.controllers, authority)) throw new Error(`${SOURCES.pools}: ${account} does not sign with ${authority}`);
  }
  for (const { address, type } of keys.multisigs) {
    const kind = KIND_OF_TYPE[type];
    if (!kind) throw new Error(`${SOURCES.keys}: ${address} is of a type Watch does not follow: ${type}`);
    multisigs[address] ??= { kind, signers: await SIGNERS[kind](address) };
  }
  if (slugs.includes(TRACKER.slug)) throw new Error(`a protocol has the slug of the key tracker, ${TRACKER.slug}`);
  const tracker = { ...TRACKER, date: dayOf(keys.read_at), multisigs: keys.multisigs.map((m) => m.address).sort() };
  return { date: listDay(inputs.programs), protocols: Object.fromEntries(protocols), tracker, programData: byKey(programData), multisigs: byKey(multisigs) };
}

/** What the site shows of the list: the limit of one chat, how many multisigs a follow of the key tracker covers, and for
 *  each protocol how many programs, stake pools and distinct multisigs one covers. The multisigs are those behind the authorities the Atlas and read-pools.mjs read. */
export function followCounts(list, { atlas, pools }, addressesPerChat = DEFAULT_LIMITS.maxWatchesPerChat) {
  const behind = multisigBySigner(list.multisigs);
  const authority = new Map(atlas.programs.map((p) => [p.id, p.authority]));
  const count = (p) => {
    const authorities = [...p.programs.map((id) => authority.get(id)), ...p.pools.flatMap((pool) => Object.values(pools.pools[pool]))];
    return { programs: p.programs.length, pools: p.pools.length, multisigs: new Set(authorities.map((a) => behind.get(a)).filter(Boolean)).size };
  };
  return { addresses_per_chat: addressesPerChat, key_tracker: { multisigs: list.tracker.multisigs.length }, protocols: Object.fromEntries(Object.entries(list.protocols).map(([slug, p]) => [slug, count(p)])) };
}

/** The Worker module's source for that list. */
export function followModuleText({ date, protocols, tracker, programData, multisigs }) {
  const quote = (s) => `'${s.replace(/[\\']/g, '\\$&')}'`;
  const array = (items, indent) => (items.length ? `[\n${items.map((s) => `${indent}  ${quote(s)},\n`).join('')}${indent}]` : '[]');
  const entries = (map, text) => Object.entries(map).map(([key, value]) => `    ${quote(key)}: ${text(value)},\n`).join('');
  return `// Generated by watch/scripts/build-follow-list.mjs from the census list, the Atlas, the key tracker and ${SOURCES.pools}; do not edit by hand.
// What /follow follows: each protocol's programs and stake pools, with the ProgramData address of each program; the
// multisigs of the key tracker; and every multisig of both with the addresses it signs with, in index order.

export const FOLLOW_LIST = Object.freeze({
  date: ${quote(date)},
  protocols: Object.freeze({
${entries(protocols, (p) => `{\n      name: ${quote(p.name)},\n      programs: ${array(p.programs, '      ')},\n      pools: ${array(p.pools, '      ')},\n    }`)}  }),
  tracker: Object.freeze({
    slug: ${quote(tracker.slug)},
    name: ${quote(tracker.name)},
    date: ${quote(tracker.date)},
    multisigs: ${array(tracker.multisigs, '    ')},
  }),
  programData: Object.freeze({
${entries(programData, quote)}  }),
  multisigs: Object.freeze({
${entries(multisigs, (m) => `{\n      kind: ${quote(m.kind)},\n      signers: ${array(m.signers, '      ')},\n    }`)}  }),
});
`;
}

/** Both outputs for the files in the repository: { path: text }. */
export async function buildFollowList() {
  const sources = Object.fromEntries(Object.keys(SOURCES).map((name) => [name, readSource(name)]));
  const list = await followList(sources);
  return { [MODULE_OUTPUT]: followModuleText(list), [APP_OUTPUT]: `${JSON.stringify(followCounts(list, sources), null, 1)}\n` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [path, text] of Object.entries(await buildFollowList())) {
    writeFileSync(resolve(REPO, path), text);
    console.log(`wrote ${path}`);
  }
}
