// Program account layouts of the upgradeable loader and loader v4. The decoders never throw: short, truncated or
// malformed bytes give null, which Watch reports as "not read" and never as a change.

import { isBytes, u32le, u64le } from './bytes.mjs';
import { addrAt } from './keys.mjs';

/** UpgradeableLoaderState tags (a u32 at byte 0). */
export const UPGRADEABLE_TAGS = Object.freeze({ uninitialized: 0, buffer: 1, program: 2, programData: 3 });

/** Bytes Watch compares for a ProgramData account: tag, deploy slot and upgrade authority. */
export const PROGRAMDATA_KEEP = Object.freeze([Object.freeze([0, 45])]);
/** Bytes Watch compares for a loader-v4 program: deploy slot, authority and status. */
export const LOADER_V4_KEEP = Object.freeze([Object.freeze([0, 48])]);

const tagOf = (b) => (isBytes(b) && b.length >= 4 ? u32le(b, 0) : null);

/** 'uninitialized' | 'buffer' | 'program' | 'program_data' for an account of the upgradeable loader, else null. */
export function upgradeableKind(b) {
  const tag = tagOf(b);
  return tag === 0 ? 'uninitialized' : tag === 1 ? 'buffer' : tag === 2 ? 'program' : tag === 3 ? 'program_data' : null;
}

/** Program account: u32 tag (2) + the ProgramData address. */
export function decodeProgramAccount(b) {
  if (tagOf(b) !== UPGRADEABLE_TAGS.program || b.length < 36) return null;
  return { programData: addrAt(b, 4) };
}

/** ProgramData: u32 tag (3) + u64 slot of the last deploy + Option<Pubkey> upgrade authority (a 1-byte tag, then
 *  32 bytes when Some). A tag of 1 with fewer than 45 bytes is a truncated read, not "no authority", so it gives null,
 *  as does an option byte other than 0 or 1. */
export function decodeProgramData(b) {
  if (tagOf(b) !== UPGRADEABLE_TAGS.programData || b.length < 13) return null;
  const option = b[12];
  if (option > 1 || (option === 1 && b.length < 45)) return null;
  return { deploySlot: u64le(b, 4), authority: option === 1 ? addrAt(b, 13) : null };
}

/** Buffer: u32 tag (1) + Option<Pubkey> authority. */
export function decodeBuffer(b) {
  if (tagOf(b) !== UPGRADEABLE_TAGS.buffer || b.length < 5) return null;
  const option = b[4];
  if (option > 1 || (option === 1 && b.length < 37)) return null;
  return { authority: option === 1 ? addrAt(b, 5) : null };
}

const LOADER_V4_STATUS = Object.freeze(['retracted', 'deployed', 'finalized']);

/** LoaderV4State: u64 slot | authority_address_or_next_version 32 | u64 status (0 retracted, 1 deployed,
 *  2 finalized). A finalized program has no authority; the same field then names its next version. */
export function decodeLoaderV4(b) {
  if (!isBytes(b) || b.length < 48) return null;
  const code = u64le(b, 40);
  const status = code < 3n ? LOADER_V4_STATUS[Number(code)] : 'unknown';
  const key = addrAt(b, 8);
  return {
    deploySlot: u64le(b, 0),
    authority: status === 'finalized' ? null : key,
    ...(status === 'finalized' ? { nextVersion: key } : {}),
    status,
  };
}
