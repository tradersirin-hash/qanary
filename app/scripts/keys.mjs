// Builds the data of the key tracker (/keys): for every program Qanary follows, who can upgrade it, and whether a post-quantum
// key is among those who approve an upgrade.
// Run from app/, after atlas.mjs:  node scripts/keys.mjs --list ../docs/readiness/infrastructure-2026-12.json --results <read.json>
//
// --list     the programs beside those of the Atlas, each with the team that runs it and a source for its address, and the team
//            behind each program of the Atlas that no listed protocol runs
// --results  the output of readiness.mjs for that list, which says where to look for each program's controller
//
// The programs are those of src/data/atlas.json and of --list. The script reads all of them again in one run (finalized, public
// RPC, read-only): the upgrade authority of each program, the multisig or governance account it derives from, and the account
// at the address of every signer that is not an Ed25519 key. It writes src/data/keys.json, and adds the counts of this run to
// `history` in the same file, so that the day a count first changes is on record.
//
// The threshold, the members and the time lock of a multisig are those of this run, so they can be newer than the Atlas page. The
// script writes nothing when an upgrade authority differs from the one in the Atlas or in --results, or no longer derives from
// its controller: who can upgrade the program then has to be looked up again. The file holds no address of a signer.
//
// The rules for a post-quantum member are those of pq-migration.mjs (addressKind, multisigPq). docs/keys.md gives each field.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { IMMUTABLE_LOADERS, LOADER_UPGRADEABLE } from '../src/lib/authority/constants.mjs';
import { decodeProgramAccount, decodeProgramData } from '../src/lib/authority/program.mjs';
import { createReaders, createRpc } from '../src/lib/authority/rpc.mjs';
import { signerFingerprint } from '../src/lib/signerFingerprint.ts';
import { confirmControllers, controlOf, countsOf, MAINNET_BETA, readAccounts, refuseSignerKeys } from './atlas.mjs';
import { addressKind, multisigPq, PQ_ACCOUNT_PROGRAMS, resolveMembers } from './pq-migration.mjs';

const ATLAS = new URL('../src/data/atlas.json', import.meta.url);
const OUT = new URL('../src/data/keys.json', import.meta.url);

/** The version of the file's fields and rules. Raise it when a count starts to mean something else. */
export const SCHEMA = 1;

/** What stands behind a program's upgrade, in the order the page lists them. */
export const STATES = ['post_quantum', 'ed25519', 'not_determined', 'no_key'];

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const tally = (names, values) => Object.fromEntries(names.map((name) => [name, values.filter((v) => v === name).length]));
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

function fail(message) {
  throw new Error(message);
}

/**
 * What stands behind the upgrade of a program. `pq`: Map(multisig → multisigPq of it).
 * - 'post_quantum': a member of its multisig is a post-quantum key;
 * - 'ed25519': one Ed25519 key, or a multisig whose members all are;
 * - 'not_determined': a DAO or another program signs, or a member is an address of unknown kind;
 * - 'no_key': nobody can upgrade it.
 */
export function stateOf({ kind, group }, pq) {
  if (kind === 'none') return 'no_key';
  if (kind === 'key') return 'ed25519';
  const answer = pq.get(group);
  return answer === 'yes' ? 'post_quantum' : answer === 'no' ? 'ed25519' : 'not_determined';
}

/** The programs of the Atlas and of the list as one: { id, label, team, protocol, atlas, authority, control }. `protocol`: the
 *  slug of the Atlas protocol whose team runs it, else null. A program both have is refused, as it would count twice, and so
 *  is one without a team. */
export function programsOf(atlas, list, results) {
  const runner = new Map();
  for (const p of atlas.protocols) for (const { id, relation } of p.programs) if (relation === 'own' && !runner.has(id)) runner.set(id, p);
  const rows = new Map(results.programs.map((p) => [p.program_id, p.upgrade_authority]));
  const fromAtlas = atlas.programs.map(({ id, label, authority, control }) => {
    const team = runner.get(id)?.name ?? list.atlas_teams[id] ?? fail(`no protocol of the Atlas runs ${id}, and atlas_teams of the list does not name its team`);
    return { id, label, team, protocol: runner.get(id)?.slug ?? null, atlas: true, authority, control };
  });
  const fromList = list.programs.map(({ id, label, team }) => {
    const row = rows.get(id) ?? fail(`the results have no row for program ${id}`);
    return { id, label, team, protocol: null, atlas: false, authority: row.address ?? null, control: controlOf(row) };
  });
  const all = [...fromAtlas, ...fromList];
  if (new Set(all.map((p) => p.id)).size !== all.length) fail('a program is in the Atlas and in the list, or twice in one of them');
  return all.sort((a, b) => byText(a.id, b.id));
}

const COUNTS = ['threshold', 'voters', 'members', 'time_lock_seconds'];

/**
 * The content of keys.json without its history. `facts`: Map(controller account → controllerOfAccount of the account read
 * now); `accounts`, `vaults`, `pqSigners`: of the members, as resolveMembers returns them. Rejects when a controller was not read
 * or is of another kind than the inputs say.
 */
export async function buildKeys({ readAt, slot, programs, facts, accounts, vaults = new Map(), pqSigners = new Map(), reviewed = PQ_ACCOUNT_PROGRAMS }) {
  const kindOf = (address) => (pqSigners.has(address) ? 'pq_account' : addressKind(address, accounts.get(address) ?? null, reviewed));
  const controlled = new Map();
  for (const p of programs) if (p.control.group) controlled.set(p.control.group, [...(controlled.get(p.control.group) ?? []), p]);
  const pq = new Map();
  for (const [group, [{ control }]] of controlled) {
    const read = facts.get(group) ?? fail(`${group} was not read`);
    if (read.type !== control.kind) fail(`${group} is ${read.type} as read now and ${control.kind} in the inputs`);
    if (read.members) pq.set(group, multisigPq(read, kindOf, vaults));
  }
  const multisigs = await Promise.all([...pq.keys()].sort(byText).map(async (address) => {
    const read = facts.get(address);
    return {
      address,
      type: read.type,
      ...pick(countsOf(read), COUNTS),
      signer_fingerprint: await signerFingerprint(read.members.map((m) => m.address)),
      post_quantum_member: pq.get(address),
      programs: controlled.get(address).length,
    };
  }));
  const rows = programs.map(({ control: { kind, group }, ...p }) => ({ ...p, kind, group, state: stateOf({ kind, group }, pq) }));
  const keys = [...new Set([...pq.keys()].flatMap((g) => facts.get(g).members.map((m) => m.address)))];
  const answers = [...pq.values()];
  return {
    schema: SCHEMA,
    read_at: readAt,
    slot,
    reviewed_programs: reviewed.map((e) => e.program).sort(),
    totals: {
      programs: { total: rows.length, ...tally(STATES, rows.map((r) => r.state)) },
      multisigs: { total: answers.length, with_a_post_quantum_member: answers.filter((a) => a === 'yes').length, not_determined: answers.filter((a) => a === 'not_determined').length },
      keys: { total: keys.length, ...tally(['ed25519_key', 'pq_account', 'other_address'], keys.map(kindOf)) },
    },
    programs: rows,
    multisigs,
  };
}

/** The file: this read, and one entry per read so far with its counts, oldest first and this one last. */
export const fileOf = (read, history) => ({ ...read, history: [...history, pick(read, ['schema', 'read_at', 'slot', 'totals'])] });

// ---------------------------------------------------------------------------------------------------------------
// Reads

/** The upgrade authority of every program as the chain has it now: { authorities: Map(id → address or null), slot }. */
export async function readAuthorities(readers, ids) {
  const programs = await readAccounts(readers, ids);
  const data = new Map();
  const authorities = new Map();
  for (const id of ids) {
    const account = programs.accounts.get(id) ?? fail(`${id} has no account`);
    if (IMMUTABLE_LOADERS.has(account.owner)) authorities.set(id, null);
    else if (account.owner === LOADER_UPGRADEABLE) data.set(id, decodeProgramAccount(account.bytes)?.programData ?? fail(`${id} does not decode as a program`));
    else fail(`${id} belongs to the loader ${account.owner}, which this script does not read`);
  }
  const heads = await readAccounts(readers, [...data.values()]);
  for (const [id, address] of data) authorities.set(id, (decodeProgramData(heads.accounts.get(address)?.bytes) ?? fail(`the ProgramData account of ${id} was not read`)).authority);
  return { authorities, slot: Math.min(programs.slot, heads.slot) };
}

async function main(argv) {
  const { values: opts } = parseArgs({ args: argv, options: { list: { type: 'string' }, results: { type: 'string' } } });
  for (const name of ['list', 'results']) if (!opts[name]) fail(`--${name} <file.json> is missing`);
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const programs = programsOf(read(ATLAS), read(opts.list), read(opts.results));
  const history = existsSync(OUT) ? read(OUT).history : [];
  const log = (line) => process.stderr.write(`${line}\n`);
  const rpc = createRpc({ endpoints: [MAINNET_BETA], minGapMs: 400, log });
  const readers = createReaders(rpc);

  const readAt = new Date().toISOString();
  log(`Reading the upgrade authority of ${programs.length} programs`);
  const now = await readAuthorities(readers, programs.map((p) => p.id));
  const moved = programs.filter((p) => now.authorities.get(p.id) !== p.authority);
  if (moved.length > 0) fail(`the upgrade authority changed since the inputs were read: ${moved.map((p) => p.id).join(', ')}`);

  const controllers = [...new Set(programs.flatMap((p) => p.control.group ?? []))].sort(byText);
  log(`Reading ${controllers.length} multisig and governance accounts`);
  const groups = await readAccounts(readers, controllers);
  const derived = new Map(programs.filter((p) => p.control.group).map((p) => [p.authority, { account: p.control.group, program: groups.accounts.get(p.control.group)?.owner }]));
  const facts = await confirmControllers(derived, groups.accounts);
  for (const [group, control] of new Map(programs.filter((p) => p.control.members !== null).map((p) => [p.control.group, p.control]))) {
    const counts = countsOf(facts.get(group));
    const changed = COUNTS.filter((k) => counts[k] !== control[k]).map((k) => `${k} ${control[k]} → ${counts[k]}`);
    if (changed.length > 0) log(`${group} changed since the inputs were read: ${changed.join(', ')}`);
  }

  const members = [...new Set([...facts.values()].flatMap((f) => (f.members ?? []).map((m) => m.address)))];
  log(`Reading the accounts of ${members.length} signers`);
  const signers = await readAccounts(readers, members);
  const { vaults, pqSigners } = await resolveMembers({ rpc, readers, addresses: members, accounts: signers.accounts, log });
  const below = [...new Set([...vaults.values()].flatMap((v) => v.facts.members.map((m) => m.address)))].filter((a) => !signers.accounts.has(a));
  const belowRead = below.length > 0 ? await readAccounts(readers, below) : null;

  const slot = Math.min(now.slot, groups.slot, signers.slot, belowRead?.slot ?? Infinity);
  const accounts = new Map([...signers.accounts, ...(belowRead?.accounts ?? [])]);
  const file = fileOf(await buildKeys({ readAt, slot, programs, facts, accounts, vaults, pqSigners }), history);
  const text = `${JSON.stringify(file, null, 1)}\n`;
  refuseSignerKeys(text, new Map([...facts, ...[...vaults].map(([address, v]) => [address, v.facts])]), new Set(programs.map((p) => p.authority)));
  writeFileSync(OUT, text);
  console.log(`Wrote ${fileURLToPath(OUT)}`);
  console.log(JSON.stringify(file.history.at(-1), null, 1));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((e) => {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  });
}
