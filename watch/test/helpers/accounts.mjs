// Hand-built account bytes for the layouts Watch reads, as the engine's readMany returns them
// ({ owner, executable, lamports, space, bytes }). Tests change one field at a time from a recorded or built account.

import { CORAL_MULTISIG, DISC, LOADER_UPGRADEABLE, LOADER_V4, SQUADS_V3, SQUADS_V4, STAKE_POOL_PROGRAMS, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../../app/src/lib/authority/constants.mjs';
import { hexToBytes } from '../../../app/src/lib/authority/bytes.mjs';
import { addressBytes } from '../../../app/src/lib/authority/keys.mjs';

const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** ProgramData head: tag 3 | slot u64 | Option<Pubkey> authority, padded to `length` bytes. */
export function programData({ slot = 100n, authority = null, space = 200000, length = 82, tag = 3, option } = {}) {
  const b = new Uint8Array(length);
  view(b).setUint32(0, tag, true);
  if (length >= 12) view(b).setBigUint64(4, BigInt(slot), true);
  if (length > 12) b[12] = option ?? (authority ? 1 : 0);
  if (authority && length >= 45) b.set(addressBytes(authority), 13);
  return { owner: LOADER_UPGRADEABLE, executable: false, lamports: 1000, space, bytes: b };
}

/** An upgradeable program account: tag 2 | ProgramData address. */
export function programAccount(pd) {
  const b = new Uint8Array(36);
  view(b).setUint32(0, 2, true);
  b.set(addressBytes(pd), 4);
  return { owner: LOADER_UPGRADEABLE, executable: true, lamports: 1000, space: 36, bytes: b };
}

/** A buffer account of the upgradeable loader: tag 1 | Option<Pubkey>. */
export function bufferAccount(authority) {
  const b = new Uint8Array(37);
  view(b).setUint32(0, 1, true);
  b[4] = 1;
  b.set(addressBytes(authority), 5);
  return { owner: LOADER_UPGRADEABLE, executable: false, lamports: 1000, space: 5000, bytes: b };
}

const V4_STATUS = { retracted: 0n, deployed: 1n, finalized: 2n };

/** A loader-v4 program: slot u64 | authority 32 | status u64, then code. */
export function loaderV4({ slot = 50n, authority, status = 'deployed', space = 60000, length = 82 } = {}) {
  const b = new Uint8Array(length);
  view(b).setBigUint64(0, BigInt(slot), true);
  b.set(addressBytes(authority), 8);
  view(b).setBigUint64(40, typeof status === 'bigint' ? status : V4_STATUS[status], true);
  return { owner: LOADER_V4, executable: status !== 'retracted', lamports: 1000, space, bytes: b };
}

/** A base mint (82 bytes): COption mint authority | supply | decimals | initialized | COption freeze authority. */
export function mint({ mintAuthority = null, freezeAuthority = null, supply = 1000n, decimals = 6, initialized = true, owner = TOKEN_PROGRAM, space = 82 } = {}) {
  const b = new Uint8Array(82);
  if (mintAuthority) {
    view(b).setUint32(0, 1, true);
    b.set(addressBytes(mintAuthority), 4);
  }
  view(b).setBigUint64(36, BigInt(supply), true);
  b[44] = decimals;
  b[45] = initialized ? 1 : 0;
  if (freezeAuthority) {
    view(b).setUint32(46, 1, true);
    b.set(addressBytes(freezeAuthority), 50);
  }
  return { owner, executable: false, lamports: 1000, space, bytes: b };
}

/** A Token-2022 mint with extensions: the base mint, padding to byte 165, the account type 1 (mint) and room for
 *  TLV entries, as the /watch dispatch read ({0, 170}) sees one. */
export function token2022Mint({ mintAuthority = null, freezeAuthority = null, space = 234 } = {}) {
  const base = mint({ mintAuthority, freezeAuthority, owner: TOKEN_2022_PROGRAM });
  const bytes = new Uint8Array(170);
  bytes.set(base.bytes);
  bytes[165] = 1;
  return { ...base, space, bytes };
}

/** A token account (165 bytes): mint | owner | amount ... */
export function tokenAccount({ mint: m, owner: o }) {
  const b = new Uint8Array(165);
  b.set(addressBytes(m), 0);
  b.set(addressBytes(o), 32);
  b[108] = 1; // state: initialized
  return { owner: TOKEN_PROGRAM, executable: false, lamports: 2039280, space: 165, bytes: b };
}

/** An SPL Token multisig (355 bytes): m | n | initialized | 11 signer slots. */
export function splMultisig({ m, signers, owner = TOKEN_PROGRAM }) {
  const b = new Uint8Array(355);
  b[0] = m;
  b[1] = signers.length;
  b[2] = 1;
  signers.forEach((s, i) => b.set(addressBytes(s), 3 + 32 * i));
  return { owner, executable: false, lamports: 3000000, space: 355, bytes: b };
}

/** A Squads v4 multisig: disc | create_key | config_authority | threshold u16 | time_lock u32 | transaction_index u64 |
 *  stale_transaction_index u64 | Option rent_collector | bump | members Vec<{ key, mask }>. */
export function squadsV4({ createKey, configAuthority = null, threshold = 2, timeLock = 0, transactionIndex = 1n, staleIndex = 0n, rentCollector = null, bump = 254, members = [] } = {}) {
  const size = 8 + 32 + 32 + 2 + 4 + 8 + 8 + 1 + (rentCollector ? 32 : 0) + 1 + 4 + 33 * members.length;
  const b = new Uint8Array(size);
  b.set(hexToBytes(DISC.squadsV4Multisig), 0);
  b.set(addressBytes(createKey), 8);
  b.set(addressBytes(configAuthority ?? SYSTEM_PROGRAM), 40);
  view(b).setUint16(72, threshold, true);
  view(b).setUint32(74, timeLock, true);
  view(b).setBigUint64(78, BigInt(transactionIndex), true);
  view(b).setBigUint64(86, BigInt(staleIndex), true);
  let o = 94;
  b[o++] = rentCollector ? 1 : 0;
  if (rentCollector) {
    b.set(addressBytes(rentCollector), o);
    o += 32;
  }
  b[o++] = bump;
  view(b).setUint32(o, members.length, true);
  o += 4;
  for (const { key, mask } of members) {
    b.set(addressBytes(key), o);
    b[o + 32] = mask;
    o += 33;
  }
  return { owner: SQUADS_V4, executable: false, lamports: 5000000, space: size, bytes: b };
}

/** A Squads v3 multisig (squads-mpl `Ms`): disc | threshold u16 | authority_index u16 | transaction_index u32 |
 *  ms_change_index u32 | bump | create_key | allow_external_execute | keys Vec<Pubkey>. */
export function squadsV3({ createKey, threshold = 2, authorityIndex = 1, transactionIndex = 1, changeIndex = 0, bump = 255, externalExecute = false, keys = [] } = {}) {
  const size = 58 + 32 * keys.length;
  const b = new Uint8Array(size);
  b.set(hexToBytes(DISC.squadsV3Ms), 0);
  view(b).setUint16(8, threshold, true);
  view(b).setUint16(10, authorityIndex, true);
  view(b).setUint32(12, transactionIndex, true);
  view(b).setUint32(16, changeIndex, true);
  b[20] = bump;
  b.set(addressBytes(createKey), 21);
  b[53] = externalExecute ? 1 : 0;
  view(b).setUint32(54, keys.length, true);
  keys.forEach((k, i) => b.set(addressBytes(k), 58 + 32 * i));
  return { owner: SQUADS_V3, executable: false, lamports: 3000000, space: size, bytes: b };
}

/** A Coral multisig: disc (the Squads v4 one: both are "Multisig") | owners Vec<Pubkey> | threshold u64 | nonce u8 |
 *  owner_set_seqno u32, zero-padded to `space` (the account is allocated for more owners than it holds). */
export function coralMultisig({ owners = [], threshold = 2, nonce = 255, seqno = 0, space = 12 + 32 * 10 + 13 } = {}) {
  const b = new Uint8Array(Math.max(space, 12 + 32 * owners.length + 13));
  b.set(hexToBytes(DISC.squadsV4Multisig), 0);
  view(b).setUint32(8, owners.length, true);
  owners.forEach((k, i) => b.set(addressBytes(k), 12 + 32 * i));
  const o = 12 + 32 * owners.length;
  view(b).setBigUint64(o, BigInt(threshold), true);
  b[o + 8] = nonce;
  view(b).setUint32(o + 9, seqno, true);
  return { owner: CORAL_MULTISIG, executable: false, lamports: 7000000, space: b.length, bytes: b };
}

/** The SPL stake pool program. */
export const [SPL_STAKE_POOL] = STAKE_POOL_PROGRAMS;

/** A stake pool: account type 1 | manager | staker | stake deposit authority | withdraw bump | validator list | reserve
 *  stake | pool mint | manager fee account | token program | total_lamports u64 | pool_token_supply u64 |
 *  last_update_epoch u64, then zeros (lockup, fees and the rest) up to `space`. Account type 2 is a validator list. */
export function stakePool({
  manager, staker, stakeDeposit, bump = 254, validatorList, reserveStake, poolMint, feeAccount, owner = SPL_STAKE_POOL, accountType = 1,
  totalLamports = 1000n, supply = 900n, epoch = 1000n, space = 611,
}) {
  const b = new Uint8Array(space);
  b[0] = accountType;
  b.set(addressBytes(manager), 1);
  b.set(addressBytes(staker), 33);
  b.set(addressBytes(stakeDeposit), 65);
  b[97] = bump;
  b.set(addressBytes(validatorList), 98);
  b.set(addressBytes(reserveStake), 130);
  b.set(addressBytes(poolMint), 162);
  b.set(addressBytes(feeAccount), 194);
  b.set(addressBytes(TOKEN_PROGRAM), 226);
  view(b).setBigUint64(258, BigInt(totalLamports), true);
  view(b).setBigUint64(266, BigInt(supply), true);
  view(b).setBigUint64(274, BigInt(epoch), true);
  return { owner, executable: false, lamports: 5143440, space, bytes: b };
}

/** A System account without data (a wallet), or with `space` bytes (80: a nonce account). */
export function systemAccount({ lamports = 1000000, space = 0 } = {}) {
  return { owner: SYSTEM_PROGRAM, executable: false, lamports, space, bytes: new Uint8Array(Math.min(space, 170)) };
}

/** A copy of an account with some bytes replaced: patch(account, offset, Uint8Array | number[]). */
export function patch(account, offset, values) {
  const bytes = account.bytes.slice();
  bytes.set(values instanceof Uint8Array ? values : Uint8Array.from(values), offset);
  return { ...account, bytes };
}
