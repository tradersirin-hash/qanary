// Squads v4 and v3 multisig accounts, their summaries in readiness.mjs's row shape, the bytes Watch compares for
// each, and the vault and authority PDAs.
// The decoders take { owner, bytes } and check the owner themselves: Coral's multisig account carries the same
// discriminator as Squads v4, and only the owner program tells them apart.

import { DISC, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM } from './constants.mjs';
import { addressBytes, addrAt, findProgramAddress, keyKind, kindCounts } from './keys.mjs';
import { bytesToHex, hexToBytes, isBytes, u16le, u32le, u32leBytes, u64le } from './bytes.mjs';

/** Member permission bits of Squads v4. */
export const SQUADS_PERMISSIONS = Object.freeze({ initiate: 1, vote: 2, execute: 4 });

/** The permission names set in a member mask, in the order initiate, vote, execute. */
export const permissionNames = (mask) => Object.keys(SQUADS_PERMISSIONS).filter((name) => (mask & SQUADS_PERMISSIONS[name]) !== 0);

/** Bytes Watch compares for a Squads v4 multisig: config authority, threshold, time lock, then everything from the
 *  rent collector on. transaction_index (78..86) and stale_transaction_index (86..94) change with every proposal,
 *  so they are zeroed. */
export const SQUADS_V4_KEEP = Object.freeze([Object.freeze([40, 78]), Object.freeze([94, Infinity])]);

const discIs = (bytes, hex) => bytesToHex(bytes.subarray(0, 8)) === hex;

/** Squads v4 `Multisig` (Anchor), github.com/Squads-Protocol/v4, programs/squads_multisig_program/src/state/multisig.rs:
 *  discriminator 8 | create_key 32 | config_authority 32 | threshold u16 | time_lock u32 (seconds between approval
 *  and execution) | transaction_index u64 | stale_transaction_index u64 | rent_collector Option<Pubkey> (Borsh: one
 *  tag byte, then 32 bytes only when Some) | bump u8 | members Vec<{ key 32, permissions u8 mask: 1 initiate,
 *  2 vote, 4 execute }>. A config_authority of all zeros means none: config changes then need a member vote.
 *  Null unless the owner is Squads v4 and the discriminator matches, and when the bytes end early, the rent collector
 *  tag is not 0 or 1, or the member vector runs past the end. */
export function decodeSquadsV4(account) {
  const { owner, bytes } = account ?? {};
  if (owner !== SQUADS_V4 || !isBytes(bytes) || bytes.length < 100 || !discIs(bytes, DISC.squadsV4Multisig)) return null;
  const rentTag = bytes[94];
  if (rentTag > 1) return null;
  let o = 95;
  let rentCollector = null;
  if (rentTag === 1) {
    if (o + 32 > bytes.length) return null;
    rentCollector = addrAt(bytes, o);
    o += 32;
  }
  if (o + 5 > bytes.length) return null;
  const bump = bytes[o];
  const count = u32le(bytes, o + 1);
  o += 5;
  if (o + count * 33 > bytes.length) return null;
  const members = Array.from({ length: count }, (_, i) => ({ key: addrAt(bytes, o + 33 * i), mask: bytes[o + 33 * i + 32] }));
  const configAuthority = addrAt(bytes, 40);
  return {
    createKey: addrAt(bytes, 8),
    configAuthority: configAuthority === SYSTEM_PROGRAM ? null : configAuthority,
    threshold: u16le(bytes, 72),
    timeLockSeconds: u32le(bytes, 74),
    transactionIndex: u64le(bytes, 78),
    staleTransactionIndex: u64le(bytes, 86),
    rentCollector,
    bump,
    members,
  };
}

/** Decodes Squads v4 bytes that maskBytes(bytes, SQUADS_V4_KEEP) produced, such as a stored Watch fingerprint. The
 *  mask zeroes the discriminator, create_key and both transaction indices, so those are left out of the result;
 *  everything Watch compares (config authority, threshold, time lock, rent collector, bump, members) is decoded as
 *  decodeSquadsV4 does. Null for bytes decodeSquadsV4 would refuse. */
export function decodeSquadsV4Kept(bytes) {
  if (!isBytes(bytes) || bytes.length < 8) return null;
  const copy = bytes.slice();
  copy.set(hexToBytes(DISC.squadsV4Multisig), 0);
  const d = decodeSquadsV4({ owner: SQUADS_V4, bytes: copy });
  if (!d) return null;
  const { createKey: _c, transactionIndex: _t, staleTransactionIndex: _s, ...kept } = d;
  return kept;
}

/** A decoded Squads v4 multisig in readiness.mjs's shape (counts only, plus the config authority and its kind). */
export function summarizeSquadsV4(d) {
  return {
    threshold: d.threshold,
    time_lock_seconds: d.timeLockSeconds,
    members: d.members.length,
    voters: d.members.filter((m) => m.mask & SQUADS_PERMISSIONS.vote).length,
    member_kinds: kindCounts(d.members.map((m) => m.key)),
    config_authority: d.configAuthority === null ? null : { address: d.configAuthority, kind: keyKind(d.configAuthority) },
  };
}

/** Squads v3 `Ms` (Anchor), github.com/Squads-Protocol/squads-mpl, programs/squads-mpl/src/state.rs:
 *  discriminator 8 | threshold u16 | authority_index u16 | transaction_index u32 | ms_change_index u32 | bump u8 |
 *  create_key 32 | allow_external_execute bool | keys Vec<Pubkey>. Null unless the owner is Squads v3 and the
 *  discriminator matches, and when the key vector runs past the end. */
export function decodeSquadsV3(account) {
  const { owner, bytes } = account ?? {};
  if (owner !== SQUADS_V3 || !isBytes(bytes) || bytes.length < 58 || !discIs(bytes, DISC.squadsV3Ms)) return null;
  const count = u32le(bytes, 54);
  if (58 + count * 32 > bytes.length) return null;
  return {
    threshold: u16le(bytes, 8),
    authorityIndex: u16le(bytes, 10),
    transactionIndex: u32le(bytes, 12),
    msChangeIndex: u32le(bytes, 16),
    bump: bytes[20],
    createKey: addrAt(bytes, 21),
    allowExternalExecute: bytes[53] === 1,
    keys: Array.from({ length: count }, (_, i) => addrAt(bytes, 58 + 32 * i)),
  };
}

/** Bytes Watch compares for a Squads v3 multisig: threshold and authority_index (8..12), then everything from
 *  ms_change_index on (ms_change_index, bump, create_key, allow_external_execute, keys). transaction_index (12..16)
 *  changes with every proposal, so it is zeroed; authority_index and ms_change_index change only when the multisig
 *  runs one of its own config instructions. */
export const SQUADS_V3_KEEP = Object.freeze([Object.freeze([8, 12]), Object.freeze([16, Infinity])]);

/** Decodes Squads v3 bytes that maskBytes(bytes, SQUADS_V3_KEEP) produced, such as a stored Watch fingerprint. The
 *  mask zeroes the discriminator and transaction_index, so transactionIndex is left out of the result; everything
 *  Watch compares (threshold, authority index, change index, bump, create key, allow_external_execute, keys) is
 *  decoded as decodeSquadsV3 does. Null for bytes decodeSquadsV3 would refuse. */
export function decodeSquadsV3Kept(bytes) {
  if (!isBytes(bytes) || bytes.length < 8) return null;
  const copy = bytes.slice();
  copy.set(hexToBytes(DISC.squadsV3Ms), 0);
  const d = decodeSquadsV3({ owner: SQUADS_V3, bytes: copy });
  if (!d) return null;
  const { transactionIndex: _t, ...kept } = d;
  return kept;
}

/** A decoded Squads v3 multisig in readiness.mjs's shape. v3 has no time lock. */
export function summarizeSquadsV3(d) {
  return { threshold: d.threshold, authority_index_max: d.authorityIndex, members: d.keys.length, member_kinds: kindCounts(d.keys) };
}

/** Vault `i` of a Squads v4 multisig: PDA ["multisig", multisig, "vault", u8 i] (state/seeds.rs, sdk/multisig/src/pda.ts). */
export async function v4VaultPda(ms, i) {
  return (await findProgramAddress(['multisig', addressBytes(ms), 'vault', Uint8Array.of(i)], SQUADS_V4))[0];
}

/** Authority `i` of a Squads v3 multisig: PDA ["squad", multisig, u32 LE i, "authority"]. Index 0 signs as the
 *  multisig PDA itself (src/lib.rs, execute_transaction). */
export async function v3AuthorityPda(ms, i) {
  return (await findProgramAddress(['squad', addressBytes(ms), u32leBytes(i), 'authority'], SQUADS_V3))[0];
}
