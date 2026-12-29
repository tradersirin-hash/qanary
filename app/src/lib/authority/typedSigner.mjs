// Native post-quantum signers, as SIMD-0759 proposes them ("typed signers"): keys of a scheme other than Ed25519 that sign a
// transaction themselves, with no account program in between. The address of one is derived from its public key and is off the
// curve, so the address alone looks like any program-derived address, and its account is an ordinary one of the System Program.
// The public key is on the chain only inside a transaction it signed. This file takes it from there and derives the address
// again: that derivation is the proof, whichever RPC endpoint sent the transaction. docs/pq-migration.md explains it.
//
// The proposal is not final and nothing on mainnet uses it yet. typedSigner.test.mjs checks this file against transactions
// recorded on Edgenet, the public test cluster that runs it.

import { u16le, u32le } from './bytes.mjs';
import { SYSTEM_PROGRAM } from './constants.mjs';
import { addrAt, base58Decode, createProgramAddress, sha256 } from './keys.mjs';

/** The first byte of a transaction with typed signatures. */
const VERSION_BYTE = 130;
/** The version getTransaction gives such a transaction, and the highest one the reads of this repository ask for. An endpoint
 *  refuses to return a transaction of a higher version than the one asked for. */
export const TYPED_TX_VERSION = 2;

const ED25519 = 0;
const ED25519_SIGNATURE = 64;

/** The post-quantum schemes by their identifier: the name, and the bytes of the public key and of the signature. */
export const TYPED_SCHEMES = Object.freeze({ 1: Object.freeze({ name: 'ML-DSA-44', publicKey: 1312, signature: 2420 }) });

/** The address of a typed signer, or null when these bytes give one on the curve, which no such signer can have. */
export async function typedSignerAddress(scheme, publicKey, bump) {
  return createProgramAddress(['typed-signer', Uint8Array.of(scheme), await sha256(publicKey), Uint8Array.of(bump)], SYSTEM_PROGRAM);
}

/**
 * The signers of a transaction with typed signatures, in the order of its addresses: { address, scheme, bump, publicKey }, with
 * bump and publicKey null for an Ed25519 key. Null for the bytes of any other transaction, for a scheme this file does not
 * know, and when the parts do not end where the bytes do. The addresses are the ones the transaction names: typedSignerOf
 * checks them.
 */
export function decodeTypedSigners(b) {
  try {
    if (b[0] !== VERSION_BYTE) return null;
    const required = b[1];
    let mask = u32le(b, 4);
    // version, header, config mask, lifetime
    let o = 1 + 3 + 4 + 32;
    const instructions = b[o++];
    const addresses = b[o++];
    if (required === 0 || required > addresses) return null;
    const names = Array.from({ length: required }, (_, i) => addrAt(b, o + 32 * i));
    o += 32 * addresses;
    for (; mask !== 0; mask >>>= 1) o += (mask & 1) * 4;
    const headers = o;
    o += 4 * instructions;
    for (let i = 0; i < instructions; i++) o += b[headers + 4 * i + 1] + u16le(b, headers + 4 * i + 2);
    const signers = [];
    for (const address of names) {
      const scheme = b[o++];
      if (scheme === ED25519) {
        signers.push({ address, scheme, bump: null, publicKey: null });
        o += ED25519_SIGNATURE;
        continue;
      }
      const known = TYPED_SCHEMES[scheme];
      if (!known) return null;
      const bump = b[o++];
      signers.push({ address, scheme, bump, publicKey: b.subarray(o, o + known.publicKey) });
      o += known.publicKey + known.signature;
    }
    return o === b.length ? signers : null;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

/** The post-quantum key that signs as `address` in the transaction `bytes`: { scheme, name }, or null when none does. */
export async function typedSignerOf(address, bytes) {
  const signer = decodeTypedSigners(bytes)?.find((s) => s.address === address && s.publicKey !== null);
  if (!signer || (await typedSignerAddress(signer.scheme, signer.publicKey, signer.bump)) !== address) return null;
  return { scheme: signer.scheme, name: TYPED_SCHEMES[signer.scheme].name };
}

/** The most base58 characters a signature entry of a known scheme takes. */
const MAX_ENTRY_TEXT = Math.ceil(Math.max(...Object.values(TYPED_SCHEMES).map((s) => 2 + s.publicKey + s.signature)) * 1.37);

/**
 * The same from a getTransaction reply in the encoding 'json' or 'jsonParsed', with no second request: { scheme, name }, or null.
 * In such a reply `signatures` holds one entry for each signer, in the order of the addresses, and the entry of a typed signer
 * is its scheme, its bump, its public key and its signature. Null for any other version, and for a malformed reply.
 */
export async function typedSignerIn(tx, address) {
  const { signatures, message } = tx?.transaction ?? {};
  if (tx?.version !== TYPED_TX_VERSION || !Array.isArray(signatures) || !Array.isArray(message?.accountKeys)) return null;
  const text = signatures[message.accountKeys.findIndex((k) => (k?.pubkey ?? k) === address)];
  if (typeof text !== 'string' || text.length > MAX_ENTRY_TEXT) return null;
  const entry = base58Decode(text);
  const known = entry && TYPED_SCHEMES[entry[0]];
  if (!known || entry.length !== 2 + known.publicKey + known.signature) return null;
  if ((await typedSignerAddress(entry[0], entry.subarray(2, 2 + known.publicKey), entry[1])) !== address) return null;
  return { scheme: entry[0], name: known.name };
}
