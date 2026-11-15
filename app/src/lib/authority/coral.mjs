// The Coral (formerly Serum) multisig: its account, the summary in readiness.mjs's row shape, the bytes Watch compares
// and the signer PDA in two forms: readiness.mjs's highest bump and the nonce the account stores. Coral's account is
// also named "Multisig", so it carries the Squads v4 discriminator, and only the owner program tells the two apart:
// decodeCoral checks the owner itself.

import { CORAL_MULTISIG, DISC } from './constants.mjs';
import { bytesToHex, isBytes, u32le, u64le } from './bytes.mjs';
import { addressBytes, addrAt, createProgramAddress, findProgramAddress, kindCounts } from './keys.mjs';

/** Bytes Watch compares for a Coral multisig: all of them (owners, threshold, nonce, owner_set_seqno and the rest of
 *  the allocated space). No field moves on ordinary use: proposals are separate Transaction accounts, and the
 *  multisig account is written only when a proposal it executes runs set_owners, change_threshold or
 *  set_owners_and_change_threshold, each of which needs the signer PDA. The discriminator is kept too, so a stored
 *  fingerprint decodes with decodeCoral as it is, and bytes that no longer hold a Coral multisig do not decode. */
export const CORAL_KEEP = Object.freeze([Object.freeze([0, Infinity])]);

const discIs = (bytes, hex) => bytesToHex(bytes.subarray(0, 8)) === hex;

/** Coral multisig `Multisig` (Anchor), github.com/coral-xyz/multisig, programs/multisig/src/lib.rs:
 *  discriminator 8 (sha256("account:Multisig"), the same as Squads v4) | owners Vec<Pubkey> | threshold u64 |
 *  nonce u8 | owner_set_seqno u32. The nonce is the bump of the signer PDA [multisig, nonce] (coralSignerFromNonce);
 *  owner_set_seqno goes up by one whenever set_owners replaces the owners. threshold is returned as a Number, as
 *  readiness.mjs reads it. Null unless the owner is the Coral program and the discriminator matches, and when the
 *  owner vector runs past the end or the bytes end before owner_set_seqno. */
export function decodeCoral(account) {
  const { owner, bytes } = account ?? {};
  if (owner !== CORAL_MULTISIG || !isBytes(bytes) || bytes.length < 12 || !discIs(bytes, DISC.squadsV4Multisig)) return null;
  const count = u32le(bytes, 8);
  const o = 12 + count * 32;
  if (o + 13 > bytes.length) return null;
  return {
    owners: Array.from({ length: count }, (_, i) => addrAt(bytes, 12 + 32 * i)),
    threshold: Number(u64le(bytes, o)),
    nonce: bytes[o + 8],
    ownerSetSeqno: u32le(bytes, o + 9),
  };
}

/** A decoded Coral multisig in readiness.mjs's shape (counts only). Coral has no time lock. */
export function summarizeCoral(d) {
  return { threshold: d.threshold, members: d.owners.length, member_kinds: kindCounts(d.owners) };
}

/** The signer of a Coral multisig as readiness.mjs derives it: findProgramAddress([multisig]) under the Coral
 *  program, the highest bump that gives a program-derived address. It needs no read, so a caller can compare it
 *  with a target before reading the multisig, as readiness.mjs's coralController does. Throws a TypeError if `ms` is
 *  not an address. */
export async function coralSignerPda(ms) {
  return (await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG))[0];
}

/** The signer of a Coral multisig as the program signs with it: createProgramAddress([multisig, u8 nonce]) under the
 *  Coral program, with the nonce the account stores. Null when the nonce is not an integer from 0 to 255 or the seeds
 *  give no program-derived address (the hash is on the curve). Throws a TypeError if `ms` is not an address.
 *  It equals coralSignerPda(ms) whenever the stored nonce is the highest bump, as it is for the recorded self-test
 *  multisig; a multisig created with a lower valid nonce signs as another address. Watch uses this form. */
export async function coralSignerFromNonce(ms, nonce) {
  const seed = addressBytes(ms);
  if (!Number.isInteger(nonce) || nonce < 0 || nonce > 255) return null;
  return createProgramAddress([seed, Uint8Array.of(nonce)], CORAL_MULTISIG);
}
