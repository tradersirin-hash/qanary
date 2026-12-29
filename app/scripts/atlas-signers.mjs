// Which multisigs changed their signers since an earlier census read, for atlas.mjs. The census keeps member counts and no
// keys, so two reads of it cannot show that one signer replaced another. The chain can, in three steps:
//
//   1. A change of the members, the threshold or the time lock of a Squads multisig sets its change index (v4:
//      stale_transaction_index, v3: ms_change_index) to its transaction index of that moment. So the transaction after
//      the change index was created after the last change: when its account is older than the earlier read, nothing changed.
//   2. A Squads v4 multisig without a config authority changes only through a config transaction. Its account holds the
//      actions, and its proposal account the time it was executed. Those at or below the change index are the changes.
//   3. Otherwise (no later transaction, an account of step 2 closed, a config authority, Squads v3, Coral): the transactions
//      of the multisig since the earlier read, and the instruction names in their logs.
//
// Steps 1 and 3 need an RPC that keeps the history. Keys are compared in memory; only counts leave this module.
import { createHash } from 'node:crypto';
import { bytesToHex, isBytes, u32le, u32leBytes, u64le } from '../src/lib/authority/bytes.mjs';
import { SQUADS_V3, SQUADS_V4 } from '../src/lib/authority/constants.mjs';
import { addressBytes, addrAt, findProgramAddress } from '../src/lib/authority/keys.mjs';
import { decodeSquadsV3, decodeSquadsV4 } from '../src/lib/authority/squads.mjs';
import { TYPED_TX_VERSION } from '../src/lib/authority/typedSigner.mjs';

/** Transactions of a multisig read per call (two accounts each). */
const PAGE = 5;
/** Transactions below the stale index looked at before the accounts count as not settling it. */
const MAX_WALK = 200;
const SIGNATURES_PER_PAGE = 1000;

const disc = (name) => createHash('sha256').update(`account:${name}`).digest('hex').slice(0, 16);
const CONFIG_TRANSACTION = disc('ConfigTransaction');
const PROPOSAL = disc('Proposal');
const hasDisc = (account, hex) => account?.owner === SQUADS_V4 && isBytes(account.bytes) && bytesToHex(account.bytes.subarray(0, 8)) === hex;

const UNCHANGED = Object.freeze({ changed: false, added: 0, removed: 0 });
const NOT_DETERMINED = Object.freeze({ changed: null, added: null, removed: null });

function u64leBytes(n) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n), true);
  return out;
}

/** The transaction index and the change index of a multisig; a Coral multisig has neither. */
function indicesOf(type, account) {
  if (type === 'squads_v4') {
    const { transactionIndex, staleTransactionIndex } = decodeSquadsV4(account);
    return { last: Number(transactionIndex), changeIndex: Number(staleTransactionIndex) };
  }
  if (type === 'squads_v3') {
    const { transactionIndex, msChangeIndex } = decodeSquadsV3(account);
    return { last: transactionIndex, changeIndex: msChangeIndex };
  }
  return { last: 0, changeIndex: 0 };
}

/** The actions of a Squads v4 `ConfigTransaction` (state/config_transaction.rs): discriminator 8 | multisig 32 |
 *  creator 32 | index u64 | bump u8 | actions Vec<ConfigAction>, a Borsh enum: 0 AddMember { key 32, permissions u8 },
 *  1 RemoveMember { key 32 }, 2 ChangeThreshold { u16 }, 3 SetTimeLock { u32 }, 4 AddSpendingLimit { create_key 32,
 *  vault_index u8, mint 32, amount u64, period u8, members Vec<32>, destinations Vec<32> }, 5 RemoveSpendingLimit { 32 },
 *  6 SetRentCollector { Option<32> }. Only the first four change who can approve, and only they set the stale index.
 *  Returns [{ type: 'add' | 'remove', key } | { type: 'setting' } | { type: 'other' }], or null for any other account.
 *  Throws on a config transaction it cannot read, so that a change is never passed over. */
export function configActions(account) {
  if (!hasDisc(account, CONFIG_TRANSACTION)) return null;
  const b = account.bytes;
  let o = 81;
  const take = (n) => {
    if (o + n > b.length) throw new RangeError('a Squads v4 config transaction is cut short');
    o += n;
    return o - n;
  };
  const vector = () => take(32 * u32le(b, take(4)));
  const readers = [
    () => ({ type: 'add', key: addrAt(b, take(33)) }),
    () => ({ type: 'remove', key: addrAt(b, take(32)) }),
    () => (take(2), { type: 'setting' }),
    () => (take(4), { type: 'setting' }),
    () => (take(74), vector(), vector(), { type: 'other' }),
    () => (take(32), { type: 'other' }),
    () => (b[take(1)] === 1 && take(32), { type: 'other' }),
  ];
  return Array.from({ length: u32le(b, take(4)) }, () => {
    const tag = b[take(1)];
    if (tag >= readers.length) throw new RangeError(`unknown Squads v4 config action ${tag}`);
    return readers[tag]();
  });
}

/** The status of a Squads v4 `Proposal` (state/proposal.rs): discriminator 8 | multisig 32 | transaction_index u64 |
 *  status, a Borsh enum: 0 Draft, 1 Active, 2 Rejected, 3 Approved, 5 Executed, 6 Cancelled, each with the i64 time it was
 *  set, and 4 Executing without one. Returns { executed, at: seconds or null }, or null for any other account. */
export function proposalStatus(account) {
  if (!hasDisc(account, PROPOSAL)) return null;
  const tag = account.bytes[48];
  if (tag > 6) throw new RangeError(`unknown Squads v4 proposal status ${tag}`);
  return { executed: tag === 5, at: tag === 4 ? null : Number(u64le(account.bytes, 49)) };
}

/** The net effect of config actions on the signers, oldest first: how many keys were added and how many removed. A key that
 *  was added and removed again counts as neither. */
export function netChange(actions) {
  const added = new Set();
  const removed = new Set();
  for (const { type, key } of actions) {
    if (type === 'add' && !removed.delete(key)) added.add(key);
    if (type === 'remove' && !added.delete(key)) removed.add(key);
  }
  return { changed: added.size + removed.size > 0, added: added.size, removed: removed.size };
}

/**
 * The changes of a Squads v4 multisig after `since` (seconds), from the accounts of its transactions at or below `stale`, its
 * stale transaction index. `read(indices)` gives { exists, actions, status } for each transaction: whether its account is
 * there, configActions of it, and proposalStatus of its proposal.
 * Returns { changes: the actions of each config transaction executed since, newest first, settled }. Not settled: the
 * account of a transaction that may have made another change is closed.
 */
export async function changesInAccounts(stale, since, read) {
  const changes = [];
  let settled = true;
  for (let top = stale; top >= 1; top -= PAGE) {
    if (stale - top >= MAX_WALK) return { changes, settled: false };
    const indices = Array.from({ length: Math.min(PAGE, top) }, (_, i) => top - i);
    for (const { exists, status, actions } of await read(indices)) {
      if (!exists) settled = false;
      if (!status?.executed || !actions?.some((a) => a.type !== 'other')) continue;
      // An executed change before `since` ends the walk: it made every older transaction stale.
      if (status.at < since) return { changes, settled };
      changes.push(actions);
    }
  }
  return { changes, settled };
}

/** True when a successful transaction at or before `slot` used `address`, so an account there is at least that old. */
async function existedAt(rpc, address, slot) {
  const signatures = await rpc.call('getSignaturesForAddress', [address, { limit: SIGNATURES_PER_PAGE, commitment: 'finalized' }]);
  return signatures.some((s) => s.err === null && s.slot <= slot);
}

/** Log lines of the instructions that change the signers of each kind of multisig. */
const SIGNER_INSTRUCTIONS = Object.freeze({
  squads_v4: /^Program log: Instruction: (ConfigTransactionExecute|MultisigAddMember|MultisigRemoveMember)$/,
  squads_v3: /^Program log: Instruction: (Add|Remove)Member(AndChangeThreshold)?$/,
  coral: /^Program log: Instruction: SetOwners(AndChangeThreshold)?$/,
});

/** How many instructions that can change the signers of `address` ran after `sinceSlot`, from the logs of its transactions;
 *  null when a transaction is missing or its logs are cut. */
export async function signerInstructionsSince(rpc, address, type, sinceSlot) {
  const signatures = [];
  for (let before; ; before = signatures.at(-1).signature) {
    const page = await rpc.call('getSignaturesForAddress', [address, { limit: SIGNATURES_PER_PAGE, commitment: 'finalized', ...(before ? { before } : {}) }]);
    const since = page.filter((s) => s.slot > sinceSlot);
    signatures.push(...since);
    if (since.length < SIGNATURES_PER_PAGE) break;
  }
  let count = 0;
  for (const { signature, err } of signatures) {
    if (err !== null) continue;
    const tx = await rpc.call('getTransaction', [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: TYPED_TX_VERSION }]);
    const logs = tx?.meta?.logMessages;
    if (!Array.isArray(logs) || logs.some((l) => l === 'Log truncated')) return null;
    count += logs.filter((l) => SIGNER_INSTRUCTIONS[type].test(l)).length;
  }
  return count;
}

/**
 * Whether the signers of one multisig changed since the earlier read: { changed: true | false | null (not determined),
 * added, removed: how many keys, null when not known }.
 * `facts` and `account`: the multisig as read now; `controlledBefore`: it had a config authority in the earlier read;
 * `since`: { slot, seconds } of that read; `readAccounts(addresses)` → accounts in the order asked; `rpc`: keeps history.
 */
export async function signerChanges({ facts, account, controlledBefore, since, readAccounts, rpc }) {
  const { type, multisig } = facts;
  const transactionPda = async (i, ...rest) =>
    (await (type === 'squads_v4'
      ? findProgramAddress(['multisig', addressBytes(multisig), 'transaction', u64leBytes(i), ...rest], SQUADS_V4)
      : findProgramAddress(['squad', addressBytes(multisig), u32leBytes(i), 'transaction'], SQUADS_V3)))[0];

  const { last, changeIndex } = indicesOf(type, account);
  if (last > changeIndex && (await existedAt(rpc, await transactionPda(changeIndex + 1), since.slot))) return UNCHANGED;

  let changes = [];
  let settled = false;
  if (type === 'squads_v4' && facts.configAuthority === null && !controlledBefore) {
    ({ changes, settled } = await changesInAccounts(changeIndex, since.seconds, async (list) => {
      const addresses = [];
      for (const i of list) addresses.push(await transactionPda(i), await transactionPda(i, 'proposal'));
      const accounts = await readAccounts(addresses);
      return list.map((_, i) => ({ exists: accounts[2 * i] !== null, actions: configActions(accounts[2 * i]), status: proposalStatus(accounts[2 * i + 1]) }));
    }));
  }
  // Each change makes the older transactions stale, so changes run in the order of their indices.
  const net = netChange(changes.reverse().flat());
  if (settled) return net;
  const count = await signerInstructionsSince(rpc, multisig, type, since.slot);
  // The history settles what the accounts leave open when it shows exactly the changes found in them.
  if (count === changes.length) return net;
  return { ...NOT_DETERMINED, changed: net.changed || (count !== null && type !== 'squads_v4') || null };
}
