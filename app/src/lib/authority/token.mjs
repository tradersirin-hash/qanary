// SPL Token and Token-2022 layouts: account type, the base mint (the same 82 bytes in both programs), the base token
// account and the SPL Token multisig; plus the pure halves of readiness.mjs's jsonParsed mint and multisig reads.

import { EXTENSION_DETAILS, NO_MULTISIG_FIELDS, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, TOKEN_SIZES } from './constants.mjs';
import { isBytes, u32le, u64le } from './bytes.mjs';
import { addrAt, isAddress, keyKind } from './keys.mjs';

/** Bytes Watch compares for a mint: both authorities, decimals and the initialized flag. The supply (36..44)
 *  changes on every mint and burn, so it is zeroed. */
export const MINT_KEEP = Object.freeze([Object.freeze([0, 36]), Object.freeze([44, 82])]);

/** Byte 165 of an extended Token-2022 account (after the base layout, padded to the token account size). */
const ACCOUNT_TYPE_OFFSET = TOKEN_SIZES.account;

/** 'mint' | 'account' | 'multisig' for an account of either token program, from its size (`space`, the full data
 *  length; `bytes` may be a slice) and, for an extended Token-2022 account, its type byte at 165. Else null. */
export function tokenAccountType(account) {
  const { owner, bytes, space } = account ?? {};
  if (owner !== TOKEN_PROGRAM && owner !== TOKEN_2022_PROGRAM) return null;
  const size = Number(space ?? (isBytes(bytes) ? bytes.length : NaN));
  if (size === TOKEN_SIZES.mint) return 'mint';
  if (size === TOKEN_SIZES.account) return 'account';
  if (size === TOKEN_SIZES.multisig) return 'multisig';
  if (owner !== TOKEN_2022_PROGRAM || !(size > ACCOUNT_TYPE_OFFSET) || !isBytes(bytes) || bytes.length <= ACCOUNT_TYPE_OFFSET) return null;
  const type = bytes[ACCOUNT_TYPE_OFFSET];
  return type === 1 ? 'mint' : type === 2 ? 'account' : null;
}

/** The base mint, 82 bytes in both token programs: COption<Pubkey> mint authority (u32 tag @0, key @4) | supply u64
 *  @36 | decimals u8 @44 | is_initialized bool @45 | COption<Pubkey> freeze authority (u32 tag @46, key @50).
 *  Null when the bytes are short or a tag or the flag is not 0 or 1. */
export function decodeMintBase(b) {
  if (!isBytes(b) || b.length < TOKEN_SIZES.mint) return null;
  const mintTag = u32le(b, 0);
  const freezeTag = u32le(b, 46);
  if (mintTag > 1 || freezeTag > 1 || b[45] > 1) return null;
  return {
    mintAuthority: mintTag === 1 ? addrAt(b, 4) : null,
    supply: u64le(b, 36),
    decimals: b[44],
    initialized: b[45] === 1,
    freezeAuthority: freezeTag === 1 ? addrAt(b, 50) : null,
  };
}

const TOKEN_ACCOUNT_STATES = Object.freeze(['uninitialized', 'initialized', 'frozen']);

/** The base token account, 165 bytes in both token programs: mint @0 | owner @32 | amount u64 @64 | COption<Pubkey>
 *  delegate (u32 tag @72, key @76) | state u8 @108 (0 uninitialized, 1 initialized, 2 frozen) | COption<u64>
 *  is_native (u32 tag @109, u64 @113) | delegated_amount u64 @121 | COption<Pubkey> close_authority (u32 tag @129,
 *  key @133). An extended Token-2022 account carries the same base. Never throws: null when the bytes are short, a
 *  tag is not 0 or 1, or the state is above 2. */
export function decodeTokenAccountBase(b) {
  if (!isBytes(b) || b.length < TOKEN_SIZES.account) return null;
  const delegateTag = u32le(b, 72);
  const nativeTag = u32le(b, 109);
  const closeTag = u32le(b, 129);
  const state = b[108];
  if (delegateTag > 1 || nativeTag > 1 || closeTag > 1 || state > 2) return null;
  return {
    mint: addrAt(b, 0),
    owner: addrAt(b, 32),
    amount: u64le(b, 64),
    delegate: delegateTag === 1 ? addrAt(b, 76) : null,
    state: TOKEN_ACCOUNT_STATES[state],
    isNative: nativeTag === 1 ? u64le(b, 113) : null,
    delegatedAmount: u64le(b, 121),
    closeAuthority: closeTag === 1 ? addrAt(b, 133) : null,
  };
}

const MAX_SIGNERS = 11;

/** SPL Token multisig, 355 bytes in both token programs: m u8 @0 | n u8 @1 | is_initialized bool @2 | 11 signer
 *  slots of 32 bytes @3, of which the first n are used. Null when the bytes are short, n exceeds 11, the flag is not
 *  0 or 1, or an initialized multisig does not have 1 <= m <= n. */
export function decodeSplMultisig(b) {
  if (!isBytes(b) || b.length < TOKEN_SIZES.multisig) return null;
  const [m, n, initialized] = b;
  if (initialized > 1 || n > MAX_SIGNERS || (initialized === 1 && (m < 1 || m > n))) return null;
  return { m, n, initialized: initialized === 1, signers: Array.from({ length: n }, (_, i) => addrAt(b, 3 + 32 * i)) };
}

/** readiness.mjs's rule for a jsonParsed SPL Token multisig (the same as solana.ts): initialized, an integer m >= 1,
 *  and at least m signers that are addresses. Returns { m, signers } or null. */
export function splMultisigFromParsed(info) {
  if (!info || typeof info !== 'object') return null;
  const m = Number(info.numRequiredSigners);
  const signers = (Array.isArray(info.signers) ? info.signers : []).filter(isAddress);
  if (info.isInitialized !== true || !Number.isInteger(m) || m < 1 || signers.length < m) return null;
  return { m, signers };
}

/** An SPL Token multisig in readiness.mjs's row shape. keys_alone_reach_threshold: the signers that are Ed25519 keys
 *  can act without any other signer. */
export function splMultisigSummary({ m, signers }) {
  const kinds = signers.map((s) => ({ address: s, kind: keyKind(s) }));
  const keys = kinds.filter((s) => s.kind === 'single_key').length;
  return { type: 'spl_token', m, n: signers.length, signers: kinds, exposed_signers: keys, keys_alone_reach_threshold: keys >= m };
}

/** The authority fields of a jsonParsed mint, as readiness.mjs classifies them: the mint and freeze authorities, and
 *  for each Token-2022 extension every field named "...authority" or "delegate" whose value is an address or null
 *  (ElGamal keys and other values are skipped), with whether the token program accepts an SPL Token multisig
 *  there, plus a few settings worth keeping and the metadata's symbol and name. */
export function mintAuthorityFields(info) {
  const extensions = [];
  let metadata = null;
  for (const ext of info?.extensions ?? []) {
    const state = ext.state && typeof ext.state === 'object' ? ext.state : {};
    const fields = [];
    for (const field of Object.keys(state).sort()) {
      if (!(/authority$/i.test(field) || field === 'delegate')) continue;
      const value = state[field];
      if (value === null) fields.push({ field, value: null });
      else if (isAddress(value)) fields.push({ field, value, tokenMultisig: !NO_MULTISIG_FIELDS.has(`${ext.extension}.${field}`) });
    }
    const details = Object.fromEntries((EXTENSION_DETAILS[ext.extension] ?? []).filter((k) => k in state).map((k) => [k, state[k]]));
    if (ext.extension === 'tokenMetadata') metadata = { symbol: state.symbol ?? null, name: state.name ?? null };
    extensions.push({ name: ext.extension, fields, ...(Object.keys(details).length ? { details } : {}) });
  }
  return {
    mintAuthority: info?.mintAuthority ?? null,
    freezeAuthority: info?.freezeAuthority ?? null,
    extensions,
    ...(metadata ? { metadata } : {}),
  };
}
