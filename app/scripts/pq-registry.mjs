// Accounts of the PQ Key Registry (github.com/solana-program/pq-key-registry), for pq-migration.mjs: where the account of
// a key is, what it holds, and when it counts as a registration. The layout and the lookup rules are those of commit
// ebb7d735c98912594d6be158b09704afa50589ce, read on 17 December 2026: interface/src/state.rs, interface/src/lib.rs and
// clients/registry-cli/src/chain.rs. One rule is stricter: the project's own tool treats an account with any other owner
// as not registered. The project calls itself a demo and has no program address yet, so nothing here runs on chain data
// until REGISTRY_PROGRAM_ID is set. docs/pq-migration.md says why a registration is not protection.
import { bytesToHex, isBytes } from '../src/lib/authority/bytes.mjs';
import { SYSTEM_PROGRAM } from '../src/lib/authority/constants.mjs';
import { addressBytes, addrAt, findProgramAddress, isAddress, keyKind } from '../src/lib/authority/keys.mjs';

/** The registry's published mainnet program address, or null while there is none. Set it only from the project's own
 *  repository: an account derived from anyone else's copy is no registration. */
export const REGISTRY_PROGRAM_ID = null;

const ACCOUNT_LENGTH = 114;
const ACCOUNT_VERSION = 1;

/**
 * The fields of a registration account, or null for anything but 114 bytes of version 1: version u8 | bump u8 |
 * wallet 32 | root 32 | lock_nonce 16 | lock 32. Every field is a byte or a byte array, so there is no padding.
 * The root is a hash. It does not tell which signature schemes, or how many keys, stand behind it.
 */
export function decodeRegistration(bytes) {
  if (!isBytes(bytes) || bytes.length !== ACCOUNT_LENGTH || bytes[0] !== ACCOUNT_VERSION) return null;
  return {
    bump: bytes[1],
    wallet: addrAt(bytes, 2),
    root: bytesToHex(bytes.subarray(34, 66)),
    lockNonce: bytesToHex(bytes.subarray(66, 82)),
    lock: bytesToHex(bytes.subarray(82, 114)),
  };
}

/** Throws unless `programId` can be a deployed registry. The repository holds 32 zero bytes as a placeholder, which is
 *  the address of the System Program: a derivation with it gives an address that looks right and means nothing. */
function checkProgramId(programId) {
  if (!isAddress(programId) || programId === SYSTEM_PROGRAM) throw new TypeError('the PQ Key Registry has no program address to look under');
}

/** The address of a key's registration account: the PDA ["registry", wallet] under the registry. Throws for a program id
 *  that cannot be the registry's, and for an address that is no Ed25519 key, which cannot register. */
export async function registrationAddress(wallet, programId) {
  checkProgramId(programId);
  if (keyKind(wallet) !== 'single_key') throw new TypeError('an address without a private key cannot register');
  return (await findProgramAddress(['registry', addressBytes(wallet)], programId))[0];
}

/**
 * What the account read at registrationAddress(wallet) says: 'registered', 'not_registered' or 'not_determined'.
 * - No account, or one the System Program owns: not registered. Anyone can send SOL to the address.
 * - Another owner than the registry, another length or version, or another wallet inside: not determined. Only the registry
 *   can put an account with data at this address, so another owner should not occur.
 */
export function registrationOf(wallet, account, programId) {
  checkProgramId(programId);
  if (account === null || account.owner === SYSTEM_PROGRAM) return 'not_registered';
  return account.owner === programId && decodeRegistration(account.bytes)?.wallet === wallet ? 'registered' : 'not_determined';
}
