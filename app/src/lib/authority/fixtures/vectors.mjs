// Hand-built account bytes for the decoder tests. Each builder writes the documented layout field by field, so a
// test reads as "these fields in, these facts out" and never depends on a recording.

import { DISC } from '../constants.mjs';
import { concatBytes, hexToBytes } from '../bytes.mjs';
import { addressBytes, base58Encode } from '../keys.mjs';

/** Addresses with a known key kind (checked against @solana/kit in keys.parity.test.mjs). */
export const KEYS = Object.freeze({
  /** On the curve: a keypair address. */
  singleKey: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  /** Off the curve: a program-derived address. */
  pda: 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW',
  /** All zeros: small order, so no key signs for it. */
  burned: '11111111111111111111111111111111',
});

/** A distinct address per n (1..255): 32 bytes of the value n. Its key kind is whatever keyKind says. */
export const key = (n) => base58Encode(new Uint8Array(32).fill(n));

/** A seeded 32-bit generator (mulberry32), so random vectors are the same on every run. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** `n` bytes from a generator made by prng. */
export const randomBytes = (next, n) => Uint8Array.from({ length: n }, () => next() & 0xff);

const u8 = (n) => Uint8Array.of(n);
function le(n, size) {
  const out = new Uint8Array(size);
  let v = BigInt(n);
  for (let i = 0; i < size; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
const u16 = (n) => le(n, 2);
const u32 = (n) => le(n, 4);
const u64 = (n) => le(n, 8);
const pubkey = (a) => (a === null ? new Uint8Array(32) : addressBytes(a));
const zeros = (n) => new Uint8Array(n);

// ---------------------------------------------------------------------------------------------------------------
// Upgradeable loader and loader v4

export const programAccountBytes = (programData) => concatBytes(u32(2), pubkey(programData));

/** ProgramData head; `option` overrides the Option tag, `length` cuts the result. */
export function programDataBytes({ slot = 0, authority = null, option = authority === null ? 0 : 1, length } = {}) {
  const full = concatBytes(u32(3), u64(slot), u8(option), pubkey(authority));
  return length === undefined ? full : full.slice(0, length);
}

export const bufferBytes = ({ authority = null, option = authority === null ? 0 : 1 } = {}) =>
  concatBytes(u32(1), u8(option), pubkey(authority));

/** LoaderV4State: status 0 retracted, 1 deployed, 2 finalized. */
export const loaderV4Bytes = ({ slot = 0, authority, status = 1 } = {}) => concatBytes(u64(slot), pubkey(authority), u64(status));

// ---------------------------------------------------------------------------------------------------------------
// Token programs

/** A base mint (82 bytes). `size` pads it, as Token-2022 does for an extended mint; `accountType` then goes at 165. */
export function mintBytes({
  mintAuthority = null, supply = 0, decimals = 0, initialized = 1, freezeAuthority = null,
  mintTag = mintAuthority === null ? 0 : 1, freezeTag = freezeAuthority === null ? 0 : 1, size = 82, accountType = 1,
} = {}) {
  const base = concatBytes(u32(mintTag), pubkey(mintAuthority), u64(supply), u8(decimals), u8(initialized), u32(freezeTag), pubkey(freezeAuthority));
  if (size === 82) return base;
  const out = new Uint8Array(size);
  out.set(base);
  if (size > 165) out[165] = accountType;
  return out;
}

/** A base token account (165 bytes): mint | owner | amount | COption delegate | state | COption is_native |
 *  delegated_amount | COption close authority. The tags follow the values unless overridden; `size` pads it, as
 *  Token-2022 does for an extended account, and `accountType` then goes at 165. */
export function tokenAccountBytes({
  mint = key(1), owner = key(2), amount = 0, delegate = null, state = 1, isNative = null, delegatedAmount = 0, closeAuthority = null,
  delegateTag = delegate === null ? 0 : 1, nativeTag = isNative === null ? 0 : 1, closeTag = closeAuthority === null ? 0 : 1, size = 165, accountType = 2,
} = {}) {
  const base = concatBytes(
    pubkey(mint), pubkey(owner), u64(amount), u32(delegateTag), pubkey(delegate), u8(state), u32(nativeTag), u64(isNative ?? 0), u64(delegatedAmount),
    u32(closeTag), pubkey(closeAuthority),
  );
  if (size === 165) return base;
  const out = new Uint8Array(size);
  out.set(base);
  if (size > 165) out[165] = accountType;
  return out;
}

/** An SPL Token multisig (355 bytes): m, n, initialized, then 11 signer slots. */
export function splMultisigBytes({ m, n, initialized = 1, signers = [] }) {
  const slots = zeros(11 * 32);
  signers.forEach((s, i) => slots.set(pubkey(s), 32 * i));
  return concatBytes(u8(m), u8(n), u8(initialized), slots);
}

// ---------------------------------------------------------------------------------------------------------------
// Squads and Coral

/** A Squads v4 Multisig account. `rentTag` overrides the rent collector's Option tag; `count` overrides the member
 *  vector's length prefix; `disc` the 8-byte discriminator. */
export function squadsV4Bytes({
  createKey = key(1), configAuthority = null, threshold = 1, timeLock = 0, transactionIndex = 0, staleTransactionIndex = 0,
  rentCollector = null, rentTag = rentCollector === null ? 0 : 1, bump = 255, members = [], count = members.length, disc = DISC.squadsV4Multisig,
} = {}) {
  return concatBytes(
    hexToBytes(disc), pubkey(createKey), pubkey(configAuthority), u16(threshold), u32(timeLock), u64(transactionIndex), u64(staleTransactionIndex),
    u8(rentTag), rentCollector === null ? zeros(0) : pubkey(rentCollector), u8(bump), u32(count),
    ...members.map(({ key: k, mask }) => concatBytes(pubkey(k), u8(mask))),
  );
}

/** A Squads v3 Ms account. */
export function squadsV3Bytes({ threshold = 1, authorityIndex = 1, transactionIndex = 0, msChangeIndex = 0, bump = 255, createKey = key(1), allowExternalExecute = 0, keys = [] } = {}) {
  return concatBytes(
    hexToBytes(DISC.squadsV3Ms), u16(threshold), u16(authorityIndex), u32(transactionIndex), u32(msChangeIndex), u8(bump), pubkey(createKey),
    u8(allowExternalExecute), u32(keys.length), ...keys.map(pubkey),
  );
}

/** A Coral multisig account: the "account:Multisig" discriminator (the same as Squads v4) | owners Vec<Pubkey> |
 *  threshold u64 | nonce u8 | owner_set_seqno u32. `count` overrides the owner vector's length prefix, `disc` the
 *  discriminator, and `size` pads the account with zeros, as Coral allocates room for more owners. */
export function coralBytes({ owners = [], threshold = 1, nonce = 255, seqno = 0, count = owners.length, disc = DISC.squadsV4Multisig, size } = {}) {
  const struct = concatBytes(hexToBytes(disc), u32(count), ...owners.map(pubkey), u64(threshold), u8(nonce), u32(seqno));
  if (size === undefined) return struct;
  const out = new Uint8Array(size);
  out.set(struct);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// SPL Governance

/** A governance account: account_type u8 | realm | governed_account, then zeros up to `length` (236 bytes, the
 *  size of the self-test's GovernanceV2 account) for the config that follows. */
export function governanceBytes({ type = 18, realm = key(1), governed = key(2), length = 236 } = {}) {
  const head = concatBytes(u8(type), pubkey(realm), pubkey(governed));
  const out = new Uint8Array(Math.max(length, 0));
  out.set(head.subarray(0, out.length));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// jsonParsed transactions (synthetic: no real transaction is recorded)

/** An unparsed or partially decoded instruction: its program and account list. Outer instructions carry a null
 *  stack height, inner ones their height (2 for a CPI from an outer instruction, 3 one level deeper). */
export const ixAccounts = (programId, accounts, stackHeight = null) => ({ accounts: [...accounts], data: '', programId, stackHeight });

/** An instruction the RPC parsed: { program, programId, parsed: { type, info }, stackHeight }. */
export const ixParsed = (program, programId, type, info, stackHeight = null) => ({ parsed: { info, type }, program, programId, stackHeight });

/** A getTransaction result in jsonParsed encoding. `inner` is [{ index, instructions }], `logs` the log messages;
 *  `version` is 'legacy', 0 or 1. The account keys list every account the instructions name, signer first. */
export function parsedTx({ instructions, inner = [], logs = [], version = 'legacy', blockTime = null, slot = 1, signature = 'sig1', err = null }) {
  const keys = [];
  const note = (a) => {
    if (typeof a === 'string' && !keys.includes(a)) keys.push(a);
  };
  for (const ix of [...instructions, ...inner.flatMap((g) => g?.instructions ?? [])]) {
    if (!ix || typeof ix !== 'object') continue;
    note(ix.programId);
    for (const a of Array.isArray(ix.accounts) ? ix.accounts : Object.values(ix.parsed?.info ?? {})) note(a);
  }
  return {
    blockTime,
    meta: { err, fee: 5000, innerInstructions: inner, logMessages: logs, postBalances: [], preBalances: [], status: err === null ? { Ok: null } : { Err: err } },
    slot,
    transaction: {
      message: {
        accountKeys: keys.map((pubkey, i) => ({ pubkey, signer: i === 0, source: 'transaction', writable: i === 0 })),
        instructions,
        recentBlockhash: key(250),
      },
      signatures: [signature],
    },
    version,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Stake pool

/** The head of a StakePool account: account_type u8 | manager | staker | stake_deposit_authority |
 *  stake_withdraw_bump_seed u8 | validator_list | reserve_stake | pool_mint | manager_fee_account |
 *  token_program_id (258 bytes), then `tail` zero bytes for the totals, fees and lockup that follow. */
export function stakePoolBytes({
  accountType = 1, manager = key(1), staker = key(2), depositAuthority = key(3), bump = 255, validatorList = key(4), reserveStake = key(5),
  poolMint = key(6), managerFeeAccount = key(7), tokenProgram = key(8), tail = 0,
} = {}) {
  return concatBytes(
    u8(accountType), pubkey(manager), pubkey(staker), pubkey(depositAuthority), u8(bump), pubkey(validatorList), pubkey(reserveStake),
    pubkey(poolMint), pubkey(managerFeeAccount), pubkey(tokenProgram), zeros(tail),
  );
}
