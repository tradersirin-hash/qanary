// Builds the data of the part of /qday that is read from the chain: for the programs of the Atlas, which kinds of keys can
// approve an upgrade today, and how far those keys have moved to post-quantum signatures.
// Run from app/, after atlas.mjs:  node scripts/pq-migration.mjs
//
// The one input is src/data/atlas.json: the programs, their kind of control, and the multisigs behind them. The page and
// the Atlas therefore always describe the same list. The upgrade authorities are those the Atlas read, at `atlas_slot`.
// The script reads each multisig and governance account again (finalized, public RPC, read-only), then the account at the
// address of every member, and writes src/data/pq.json. A member off the curve that holds no data may be the vault of another
// multisig: its own history gives candidates, a derivation decides, and that multisig's members are read one level down.
// The file holds counts. It names no program or key, and a multisig only when it has a post-quantum member.
// Each run adds its counts to `history` in the same file.
//
// It writes nothing when an account no longer decodes or no longer derives the upgrade authority, when a threshold, the
// number of members or voters, a time lock or the kind of config authority differs from atlas.json, or when the number of
// distinct signer keys does: the Atlas then has to be built again. A signer replaced by another one can pass, because only
// counts are compared: they then describe the new signer.
//
// docs/pq-migration.md gives the rule behind each count and what it does not prove.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isBytes } from '../src/lib/authority/bytes.mjs';
import { controllerOfAccount, memberKeysToAct } from '../src/lib/authority/classify.mjs';
import { SYSTEM_PROGRAM } from '../src/lib/authority/constants.mjs';
import { addrAt, addressBytes, createProgramAddress, keyKind } from '../src/lib/authority/keys.mjs';
import { createReaders, createRpc } from '../src/lib/authority/rpc.mjs';
import { v3AuthorityPda, v4VaultPda } from '../src/lib/authority/squads.mjs';
import { confirmControllers, countsOf, MAINNET_BETA, readAccounts, refuseSignerKeys } from './atlas.mjs';
import { REGISTRY_PROGRAM_ID, registrationAddress, registrationOf } from './pq-registry.mjs';

const ATLAS = new URL('../src/data/atlas.json', import.meta.url);
const OUT = new URL('../src/data/pq.json', import.meta.url);

/** The version of the file's fields and rules. Raise it when a count starts to mean something else. Each read in `history`
 *  keeps the version it was made with. Version 2 follows a member that is the vault of another multisig one level down,
 *  counts the second address of a reviewed post-quantum account as one, counts the multisigs whose answer is not determined,
 *  names the multisigs that have a post-quantum member, and lists the reviewed programs it counted with. */
export const SCHEMA = 2;

/** The highest vault index of a Squads multisig that is tried when a member may be one of its vaults. The Squads app uses 0. */
export const MAX_VAULT_INDEX = 15;

/**
 * Post-quantum account programs someone has reviewed. Empty: none has been. An entry is
 * { program, layouts: [{ length, nonce, checker, systemBump? }], checkers }: the accounts the program keeps, by their exact
 * length, with the byte offsets of the 32-byte nonce and of the address of the program that checks the signature, and the
 * Set of those checkers that were reviewed too. `systemBump`, when the program signs for the account through a second
 * address as well: the offset of the bump that derives that address from the account's own (seeds: the account's address and
 * the bump, under `program`). Such an address keeps no data, so only the derivation shows whose it is. docs/pq-migration.md
 * lists what a review has to settle before an entry goes in.
 */
export const PQ_ACCOUNT_PROGRAMS = Object.freeze([]);

const KINDS = ['ed25519_key', 'pq_account', 'other_address'];
const ALONE = ['yes', 'no', 'not_determined'];
const SIGNERS = ['ed25519_keys', 'post_quantum_signer_needed', 'not_determined', 'no_key'];
// A published plan is stated by a team and a backup key is in `registry`: neither is a count over these reads.
const STEPS = ['keys_known', 'post_quantum_signer_added', 'ed25519_keys_removed'];
const ANSWERS = ['yes', 'no', 'not_determined', 'does_not_apply'];

function fail(message) {
  throw new Error(message);
}

/** How many of `values` are each of `names`, zeros included. */
const tally = (names, values) => Object.fromEntries(names.map((name) => [name, values.filter((v) => v === name).length]));

// ---------------------------------------------------------------------------------------------------------------
// Rules

/** True for a finished account of a reviewed post-quantum account program: a known length, a nonce that is not zero, and a
 *  reviewed program that checks its signatures. The owner alone is not enough: the same program can own accounts of
 *  another type, and an account can name a checker that checks nothing. */
function isPqAccount(account, reviewed) {
  const entry = reviewed.find((e) => e.program === account?.owner);
  if (!entry || !isBytes(account.bytes)) return false;
  const layout = entry.layouts.find((l) => l.length === account.bytes.length);
  if (!layout) return false;
  return account.bytes.subarray(layout.nonce, layout.nonce + 32).some((b) => b !== 0) && entry.checkers.has(addrAt(account.bytes, layout.checker));
}

/**
 * What can sign for an address:
 * - 'ed25519_key': it is on the Ed25519 curve, so its private key signs, whatever its account holds;
 * - 'pq_account': it is off the curve and an account of a reviewed post-quantum account program;
 * - 'other_address': anything else, such as a vault, an address without an account, or an address no key can sign for. It
 *   never counts as post-quantum.
 */
export function addressKind(address, account, reviewed = PQ_ACCOUNT_PROGRAMS) {
  const kind = keyKind(address);
  if (kind === 'single_key') return 'ed25519_key';
  return kind === 'pda' && isPqAccount(account, reviewed) ? 'pq_account' : 'other_address';
}

/**
 * Whether `address` is the second address of an account of a reviewed post-quantum account program, among `accounts` (Map
 * address → account): the address derived from that account's address and the bump at `systemBump` of its layout. Returns
 * { account, program } or null. As for vaultOf, only the derivation proves it.
 */
export async function systemAddressOf(address, accounts, reviewed = PQ_ACCOUNT_PROGRAMS) {
  for (const [owner, account] of accounts) {
    if (!isPqAccount(account, reviewed)) continue;
    const entry = reviewed.find((e) => e.program === account.owner);
    const layout = entry.layouts.find((l) => l.length === account.bytes.length);
    if (!Number.isInteger(layout.systemBump)) continue;
    const derived = await createProgramAddress([addressBytes(owner), Uint8Array.of(account.bytes[layout.systemBump])], entry.program).catch(() => null);
    if (derived === address) return { account: owner, program: entry.program };
  }
  return null;
}

/** Whether the Ed25519 members of a multisig can propose, approve and execute a transaction with nobody else, by the rule
 *  Scan uses (memberKeysToAct). 'no' says that a post-quantum member has to take part, even if every other address were an
 *  Ed25519 key; when one of those others is what is missing, it is 'not_determined', because such a key may stand behind it. */
export function ed25519Alone(facts, kindOf) {
  const canAct = (...kinds) => memberKeysToAct({ ...facts, members: facts.members.map((m) => ({ ...m, kind: kinds.includes(kindOf(m.address)) ? 'single_key' : null })) }) !== null;
  if (canAct('ed25519_key')) return 'yes';
  return canAct(...KINDS) && !canAct('ed25519_key', 'other_address') ? 'no' : 'not_determined';
}

/** What signs as a multisig's config authority: 'none' without one, or with one no key can sign for. */
const configKind = ({ configAuthority: config }, kindOf) => (!config || config.kind === 'burned' ? 'none' : kindOf(config.address));

/** Who can approve an upgrade of a program. `facts`: its controller as read now, when the Atlas has one. An Ed25519 config
 *  authority can change the members and the threshold alone, so it counts like Ed25519 members that can act alone. One
 *  without a private key does not change the answer for members that can: they approve today, whoever could replace them. */
export function upgradeSigners({ kind }, facts, kindOf) {
  if (kind === 'none') return 'no_key';
  if (kind === 'key') return 'ed25519_keys';
  if (!facts?.members) return 'not_determined';
  const alone = ed25519Alone(facts, kindOf);
  const config = configKind(facts, kindOf);
  if (alone === 'yes' || config === 'ed25519_key') return 'ed25519_keys';
  return alone === 'no' && config !== 'other_address' ? 'post_quantum_signer_needed' : 'not_determined';
}

/** The answers to the three steps that can be read from the chain, for one program. Whether the keys are known and whether
 *  one is post-quantum is asked of the members that may vote: a member that can only create or execute transactions approves
 *  nothing, and neither does the config authority. countPq counts the config authorities on their own. */
export function stepAnswers(control, facts, kindOf) {
  const signers = upgradeSigners(control, facts, kindOf);
  if (signers === 'no_key') return { keys_known: 'does_not_apply', post_quantum_signer_added: 'does_not_apply', ed25519_keys_removed: 'does_not_apply' };
  // A governance or another program signs: the keys behind it are not read, so they stand here as one other address.
  const voters = control.kind === 'key' ? ['ed25519_key'] : (facts?.members?.filter((m) => m.vote).map((m) => kindOf(m.address)) ?? ['other_address']);
  const unknown = voters.includes('other_address');
  return {
    keys_known: unknown ? 'not_determined' : 'yes',
    post_quantum_signer_added: voters.includes('pq_account') ? 'yes' : unknown ? 'not_determined' : 'no',
    // Never 'yes' from these reads: an approved transaction, a spending limit or whoever can upgrade the program that checks
    // the signatures can each leave a way for an Ed25519 key.
    ed25519_keys_removed: signers === 'ed25519_keys' ? 'no' : 'not_determined',
  };
}

/**
 * Whether a member is post-quantum: 'yes', 'no' or 'not_determined'. An Ed25519 key is not, and an account of a reviewed
 * program is. Any other address is not determined, unless `vaults` shows it to be the vault of another multisig: then the
 * answer comes from that multisig's members, one level down. A member down there that is itself any other address, even a
 * vault, leaves the answer not determined.
 */
export function memberPq(address, kindOf, vaults = new Map()) {
  const kind = kindOf(address);
  if (kind !== 'other_address') return kind === 'pq_account' ? 'yes' : 'no';
  const vault = vaults.get(address);
  if (!vault) return 'not_determined';
  const below = vault.facts.members.map((m) => kindOf(m.address));
  return below.includes('pq_account') ? 'yes' : below.includes('other_address') ? 'not_determined' : 'no';
}

/** A multisig's answer from its members: 'yes' when one of them is post-quantum, 'not_determined' when none is and one is not
 *  determined, and 'no' otherwise. */
export function multisigPq(facts, kindOf, vaults = new Map()) {
  const answers = facts.members.map((m) => memberPq(m.address, kindOf, vaults));
  return answers.includes('yes') ? 'yes' : answers.includes('not_determined') ? 'not_determined' : 'no';
}

/**
 * Whether `address` is a vault of one of the multisigs in `accounts` (Map address → account): the address of vault i of a
 * Squads v4 multisig, or of authority i of a Squads v3 multisig, for i from 0 to `maxIndex`. Returns { multisig, index,
 * facts } or null. Only the derivation proves it: how the candidates were found does not matter, and an account that does not
 * decode as such a multisig is never one.
 */
export async function vaultOf(address, accounts, maxIndex = MAX_VAULT_INDEX) {
  for (const [multisig, account] of accounts) {
    const facts = controllerOfAccount(multisig, account);
    if (!facts || (facts.type !== 'squads_v4' && facts.type !== 'squads_v3')) continue;
    const derive = facts.type === 'squads_v4' ? v4VaultPda : v3AuthorityPda;
    for (let index = 0; index <= maxIndex; index++) if ((await derive(multisig, index)) === address) return { multisig, index, facts };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The file

/**
 * The counts of one read. `facts`: Map(multisig or governance account → controllerOfAccount of the account read now);
 * `accounts`: Map(address → the account at each member and config authority, or null), the members of `vaults` included;
 * `registry`: from readRegistry; `vaults` and `systems`: from resolveMembers. A member in `systems` counts as a post-quantum
 * account. Throws when the accounts and the Atlas disagree.
 */
export function countPq({ atlas, facts, accounts, registry, reviewed = PQ_ACCOUNT_PROGRAMS, vaults = new Map(), systems = new Map() }) {
  const changed = (what) => fail(`${what} since the Atlas was read: build the Atlas again`);
  for (const group of atlas.groups) {
    const read = facts.get(group.address) ?? fail(`${group.address} was not read`);
    const now = countsOf(read);
    if (read.type !== group.type || Object.keys(now).some((k) => now[k] !== group[k])) changed(`${group.address} changed`);
  }
  const multisigGroups = atlas.groups.filter((g) => facts.get(g.address).members);
  const multisigs = multisigGroups.map((g) => facts.get(g.address));
  const keys = [...new Set(multisigs.flatMap((f) => f.members.map((m) => m.address)))];
  if (keys.length !== atlas.totals.signer_keys) changed('the signers of a multisig changed');

  const kindOf = (address) => {
    if (!accounts.has(address)) fail('the account of a signer was not read');
    return systems.has(address) ? 'pq_account' : addressKind(address, accounts.get(address), reviewed);
  };
  const rows = atlas.programs.map(({ control }) => [control, control.group ? facts.get(control.group) : null, kindOf]);
  const answers = rows.map((row) => stepAnswers(...row));
  const used = new Map([...vaults].filter(([address]) => keys.includes(address)));
  const pq = multisigs.map((f) => multisigPq(f, kindOf, used));
  const below = [...new Set([...used.values()].flatMap((v) => v.facts.members.map((m) => m.address)))];
  return {
    // The rules a read was made with, beside `schema`: a read with other reviewed programs can count other members.
    reviewed_programs: reviewed.map((e) => e.program).sort(),
    keys: { total: keys.length, ...tally(KINDS, keys.map(kindOf)) },
    multisigs: {
      total: multisigs.length,
      with_a_post_quantum_member: pq.filter((a) => a === 'yes').length,
      post_quantum_member_not_determined: pq.filter((a) => a === 'not_determined').length,
      // A multisig is named only for having a post-quantum member: next to a name, "no" or "not determined" would read as a
      // judgement of its team.
      with_a_post_quantum_member_addresses: multisigGroups.filter((_, i) => pq[i] === 'yes').map((g) => g.address).sort(),
      ed25519_members_can_act_alone: tally(ALONE, multisigs.map((f) => ed25519Alone(f, kindOf))),
      config_authority: tally(['none', ...KINDS], multisigs.map((f) => configKind(f, kindOf))),
    },
    // Members that are the vault of another multisig, and the distinct members of those multisigs, one level down.
    vaults: { total: used.size, members: { total: below.length, ...tally(KINDS, below.map(kindOf)) } },
    programs: { total: rows.length, ...tally(SIGNERS, rows.map((row) => upgradeSigners(...row))) },
    steps: Object.fromEntries(STEPS.map((step) => [step, tally(ANSWERS, answers.map((a) => a[step]))])),
    registry,
  };
}

/** The whole file: this read, then every read so far with this one at the end. `slots`: those its accounts were read at;
 *  the read gets the lowest, because nothing in it is older than that. */
export function fileOf({ readAt, slots, atlasSlot, counts, history }) {
  const read = { schema: SCHEMA, read_at: readAt, slot: Math.min(...slots), atlas_slot: atlasSlot, ...counts };
  return { ...read, history: [...history, read] };
}

// ---------------------------------------------------------------------------------------------------------------
// Reads

/** How many of `keys` have a registration in the PQ Key Registry. While the registry has no program address there is
 *  nothing to read, so every count is null and never 0. */
export async function readRegistry(readers, keys, programId = REGISTRY_PROGRAM_ID) {
  if (programId === null) return { program_id: null, keys_registered: null, keys_not_registered: null, keys_not_determined: null };
  const wallets = keys.filter((key) => keyKind(key) === 'single_key');
  const addresses = await Promise.all(wallets.map((wallet) => registrationAddress(wallet, programId)));
  const { accounts } = await readAccounts(readers, addresses);
  const found = tally(['registered', 'not_registered', 'not_determined'], wallets.map((wallet, i) => registrationOf(wallet, accounts.get(addresses[i]), programId)));
  return { program_id: programId, keys_registered: found.registered, keys_not_registered: found.not_registered, keys_not_determined: found.not_determined };
}

/** True when nothing is kept at an address, or only lamports: no account, or one the System Program owns with no data. A
 *  vault of a Squads multisig looks like this, and so do many other addresses. */
export const holdsNoData = (account) => account === null || (account?.owner === SYSTEM_PROGRAM && isBytes(account.bytes) && account.bytes.length === 0);

/**
 * Accounts an address may derive from, from its own history: every account of its `ends` oldest and `ends` newest
 * transactions that did not fail. The oldest are reached only within `pages` pages of 1000 signatures. These are candidates:
 * vaultOf and systemAddressOf decide. A Squads instruction can come from another program (a vault approving for its
 * multisig, or a post-quantum account program signing for its account), so no transaction is left out for where it ran.
 */
export async function vaultCandidates(rpc, address, { pages = 3, ends = 5 } = {}) {
  const signatures = [];
  let before = null;
  for (let page = 0; page < pages; page++) {
    const read = await rpc.call('getSignaturesForAddress', [address, { limit: 1000, commitment: 'finalized', ...(before ? { before } : {}) }]);
    if (!Array.isArray(read) || read.length === 0) break;
    signatures.push(...read);
    if (read.length < 1000) break;
    before = read.at(-1).signature;
  }
  const ok = signatures.filter((s) => s && !s.err && typeof s.signature === 'string');
  const picked = [...new Set([...ok.slice(-ends), ...ok.slice(0, ends)].map((s) => s.signature))];
  const found = new Set();
  for (const signature of picked) {
    const tx = await rpc.call('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]);
    const message = tx?.transaction?.message;
    if (!message || !Array.isArray(message.accountKeys)) continue;
    const loaded = tx.meta?.loadedAddresses ?? {};
    for (const k of [...message.accountKeys, ...(loaded.writable ?? []), ...(loaded.readonly ?? [])]) if (k !== address) found.add(k);
  }
  return [...found];
}

/**
 * What signs for the members among `addresses` that are off the curve and hold no data: `systems`, Map(address →
 * systemAddressOf it) for the second address of a reviewed post-quantum account; `vaults`, Map(address → vaultOf it) for the
 * vault of another multisig. A member in neither stays an address of unknown kind.
 */
export async function resolveMembers({ rpc, readers, addresses, accounts, reviewed = PQ_ACCOUNT_PROGRAMS, log = () => {} }) {
  const vaults = new Map();
  const systems = new Map();
  for (const address of addresses) {
    const account = accounts.get(address) ?? null;
    if (keyKind(address) !== 'pda' || addressKind(address, account, reviewed) !== 'other_address' || !holdsNoData(account)) continue;
    const candidates = await vaultCandidates(rpc, address);
    const read = candidates.length === 0 ? new Map() : (await readAccounts(readers, candidates)).accounts;
    const system = await systemAddressOf(address, read, reviewed);
    const vault = system ? null : await vaultOf(address, read);
    if (system) systems.set(address, system);
    if (vault) vaults.set(address, vault);
    log(system ? 'A member is the second address of a reviewed post-quantum account'
      : vault ? `A member is vault ${vault.index} of a ${vault.facts.type} multisig with ${vault.facts.members.length} members`
        : 'A member off the curve is nothing this read can show');
  }
  return { vaults, systems };
}

async function main() {
  const atlas = JSON.parse(readFileSync(ATLAS, 'utf8'));
  const history = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).history : [];
  const log = (line) => process.stderr.write(`${line}\n`);
  const rpc = createRpc({ endpoints: [MAINNET_BETA], minGapMs: 1000, log });
  const readers = createReaders(rpc);

  const readAt = new Date().toISOString();
  log(`Reading ${atlas.groups.length} multisig and governance accounts`);
  const groups = await readAccounts(readers, atlas.groups.map((g) => g.address));
  const controlled = atlas.programs.filter((p) => p.control.group);
  const facts = await confirmControllers(new Map(controlled.map((p) => [p.authority, { account: p.control.group, program: groups.accounts.get(p.control.group)?.owner }])), groups.accounts);

  const members = [...new Set([...facts.values()].flatMap((f) => (f.members ?? []).map((m) => m.address)))];
  const configs = [...facts.values()].flatMap((f) => f.configAuthority?.address ?? []);
  log(`Reading the accounts of ${members.length} members and ${configs.length} config authorities`);
  const signers = await readAccounts(readers, [...new Set([...members, ...configs])]);

  log('Looking for members that are the vault of another multisig');
  const { vaults, systems } = await resolveMembers({ rpc, readers, addresses: members, accounts: signers.accounts, log });
  const below = [...new Set([...vaults.values()].flatMap((v) => v.facts.members.map((m) => m.address)))].filter((a) => !signers.accounts.has(a));
  const belowRead = below.length > 0 ? await readAccounts(readers, below) : null;
  const accounts = new Map([...signers.accounts, ...(belowRead?.accounts ?? [])]);

  const counts = countPq({ atlas, facts, accounts, vaults, systems, registry: await readRegistry(readers, members) });
  const file = fileOf({ readAt, slots: [groups.slot, signers.slot, ...(belowRead ? [belowRead.slot] : [])], atlasSlot: atlas.slot, counts, history });
  const text = `${JSON.stringify(file, null, 1)}\n`;
  refuseSignerKeys(text, new Map([...facts, ...[...vaults].map(([address, v]) => [address, v.facts])]), new Set());
  for (const { multisig } of vaults.values()) if (text.includes(multisig)) throw new Error('the file would hold the address of a multisig one level down');
  writeFileSync(OUT, text);
  console.log(`Wrote ${fileURLToPath(OUT)}`);
  console.log(JSON.stringify(file.history.at(-1), null, 1));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((e) => {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  });
}
