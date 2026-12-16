// Builds the data of the part of /qday that is read from the chain: for the programs of the Atlas, which kinds of keys can
// approve an upgrade today, and how far those keys have moved to post-quantum signatures.
// Run from app/, after atlas.mjs:  node scripts/pq-migration.mjs
//
// The one input is src/data/atlas.json: the programs, their kind of control, and the multisigs behind them. The page and
// the Atlas therefore always describe the same list. The upgrade authorities are those the Atlas read, at `atlas_slot`.
// The script reads each multisig and governance account again (finalized, public RPC, read-only), then the account at the
// address of every member, and writes src/data/pq.json. The file holds counts and names no program, multisig or key.
// Each run adds its counts to `history` in the same file.
//
// It writes nothing when an account no longer decodes or no longer derives the upgrade authority, or when a multisig's
// threshold, members, time lock or config authority differ from atlas.json: the Atlas then has to be built again.
//
// docs/pq-migration.md gives the rule behind each count and what it does not prove.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isBytes } from '../src/lib/authority/bytes.mjs';
import { addrAt, keyKind } from '../src/lib/authority/keys.mjs';
import { createReaders, createRpc } from '../src/lib/authority/rpc.mjs';
import { confirmControllers, countsOf, MAINNET_BETA, readAccounts, refuseSignerKeys } from './atlas.mjs';
import { REGISTRY_PROGRAM_ID, registrationAddress, registrationOf } from './pq-registry.mjs';

const ATLAS = new URL('../src/data/atlas.json', import.meta.url);
const OUT = new URL('../src/data/pq.json', import.meta.url);

/** The version of the file's fields and rules. Raise it when a count starts to mean something else. */
export const SCHEMA = 1;

/**
 * Post-quantum account programs someone has reviewed. Empty: none has been. An entry is
 * { program, layouts: [{ length, nonce, checker }], checkers }: the accounts the program keeps, by their exact length, with
 * the byte offsets of the 32-byte nonce and of the address of the program that checks the signature, and the Set of those
 * checkers that were reviewed too. docs/pq-migration.md lists what a review has to settle before an entry goes in.
 */
export const PQ_ACCOUNT_PROGRAMS = Object.freeze([]);

const KINDS = ['ed25519_key', 'pq_account', 'other_address'];
const REACH = ['yes', 'no', 'not_determined'];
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

/** Whether the Ed25519 members of a multisig reach its threshold with nobody else's vote. Members without the permission
 *  to vote do not count. 'no' says that a post-quantum member has to vote; when some other address is the one missing, it
 *  is 'not_determined', because an Ed25519 key may stand behind it. */
export function ed25519Reach({ threshold, members }, kindOf) {
  const voters = tally(KINDS, [...new Set(members.filter((m) => m.vote).map((m) => m.address))].map(kindOf));
  if (voters.ed25519_key >= threshold) return 'yes';
  return voters.other_address === 0 && voters.ed25519_key + voters.pq_account >= threshold ? 'no' : 'not_determined';
}

/** What signs as a multisig's config authority: 'none' without one, or with one no key can sign for. */
const configKind = ({ configAuthority: config }, kindOf) => (!config || config.kind === 'burned' ? 'none' : kindOf(config.address));

/** Who can approve an upgrade of a program. `facts`: its controller as read now, when the Atlas has one. An Ed25519 config
 *  authority can change the members and the threshold alone, so it counts like enough Ed25519 votes. */
export function upgradeSigners({ kind }, facts, kindOf) {
  if (kind === 'none') return 'no_key';
  if (kind === 'key') return 'ed25519_keys';
  if (!facts?.members) return 'not_determined';
  const reach = ed25519Reach(facts, kindOf);
  const config = configKind(facts, kindOf);
  if (reach === 'yes' || config === 'ed25519_key') return 'ed25519_keys';
  return reach === 'no' && config !== 'other_address' ? 'post_quantum_signer_needed' : 'not_determined';
}

/** The answers to the three steps that can be read from the chain, for one program. Only accounts that may vote count: a
 *  member that can only create or execute transactions approves nothing. */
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

// ---------------------------------------------------------------------------------------------------------------
// The file

/**
 * The counts of one read. `facts`: Map(multisig or governance account → controllerOfAccount of the account read now);
 * `accounts`: Map(address → the account at each member and config authority, or null); `registry`: from readRegistry.
 * Throws when the accounts and the Atlas disagree.
 */
export function countPq({ atlas, facts, accounts, registry, reviewed = PQ_ACCOUNT_PROGRAMS }) {
  const changed = (what) => fail(`${what} since the Atlas was read: build the Atlas again`);
  for (const group of atlas.groups) {
    const read = facts.get(group.address) ?? fail(`${group.address} was not read`);
    const now = countsOf(read);
    if (read.type !== group.type || Object.keys(now).some((k) => now[k] !== group[k])) changed(`${group.address} changed`);
  }
  const multisigs = atlas.groups.map((g) => facts.get(g.address)).filter((f) => f.members);
  const keys = [...new Set(multisigs.flatMap((f) => f.members.map((m) => m.address)))];
  if (keys.length !== atlas.totals.signer_keys) changed('the signers of a multisig changed');

  const kindOf = (address) => {
    if (!accounts.has(address)) fail('the account of a signer was not read');
    return addressKind(address, accounts.get(address), reviewed);
  };
  const rows = atlas.programs.map(({ control }) => [control, control.group ? facts.get(control.group) : null, kindOf]);
  const answers = rows.map((row) => stepAnswers(...row));
  return {
    keys: { total: keys.length, ...tally(KINDS, keys.map(kindOf)) },
    multisigs: {
      total: multisigs.length,
      with_a_post_quantum_member: multisigs.filter((f) => f.members.some((m) => kindOf(m.address) === 'pq_account')).length,
      ed25519_voters_reach_threshold: tally(REACH, multisigs.map((f) => ed25519Reach(f, kindOf))),
      config_authority: tally(['none', ...KINDS], multisigs.map((f) => configKind(f, kindOf))),
    },
    programs: { total: rows.length, ...tally(SIGNERS, rows.map((row) => upgradeSigners(...row))) },
    steps: Object.fromEntries(STEPS.map((step) => [step, tally(ANSWERS, answers.map((a) => a[step]))])),
    registry,
  };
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

async function main() {
  const atlas = JSON.parse(readFileSync(ATLAS, 'utf8'));
  const history = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).history : [];
  const log = (line) => process.stderr.write(`${line}\n`);
  const readers = createReaders(createRpc({ endpoints: [MAINNET_BETA], minGapMs: 1000, log }));

  const readAt = new Date().toISOString();
  log(`Reading ${atlas.groups.length} multisig and governance accounts`);
  const groups = await readAccounts(readers, atlas.groups.map((g) => g.address));
  const controlled = atlas.programs.filter((p) => p.control.group);
  const facts = await confirmControllers(new Map(controlled.map((p) => [p.authority, { account: p.control.group, program: groups.accounts.get(p.control.group)?.owner }])), groups.accounts);

  const members = [...new Set([...facts.values()].flatMap((f) => (f.members ?? []).map((m) => m.address)))];
  const configs = [...facts.values()].flatMap((f) => f.configAuthority?.address ?? []);
  log(`Reading the accounts of ${members.length} members and ${configs.length} config authorities`);
  const signers = await readAccounts(readers, [...new Set([...members, ...configs])]);

  const counts = countPq({ atlas, facts, accounts: signers.accounts, registry: await readRegistry(readers, members) });
  const read = { read_at: readAt, slot: Math.min(groups.slot, signers.slot), atlas_slot: atlas.slot, ...counts };
  const text = `${JSON.stringify({ schema: SCHEMA, ...read, history: [...history, read] }, null, 1)}\n`;
  refuseSignerKeys(text, facts, new Set());
  writeFileSync(OUT, text);
  console.log(`Wrote ${fileURLToPath(OUT)}`);
  console.log(JSON.stringify(read, null, 1));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((e) => {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  });
}
