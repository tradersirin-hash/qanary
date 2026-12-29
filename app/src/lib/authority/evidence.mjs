// Evidence levels and plain-fact text for an authority. Every line states what was read and how it is known;
// none of it rates the control it describes.

import { isAddress, keyKind } from './keys.mjs';

export const EVIDENCE_TEXT = Object.freeze({
  verified: 'verified on-chain',
  inferred: 'inferred from history',
  not_identified: 'not identified',
  not_read: 'not read',
});

/** Classes whose answer comes from the account itself: no history is involved. */
const SETTLED_CLASSES = Object.freeze(['none', 'single_key', 'spl_multisig', 'builtin', 'closed']);

/** The evidence level of a classified authority (readiness.mjs's { class, controller } shape). It keys on
 *  controller.verified and never on the controller's `evidence` string: 'account_owner' appears both for an address
 *  that is itself a Squads or governance account (verified) and for the owner fallback of a PDA (not verified). */
export function evidenceLevel(r) {
  if (!r || r.class === 'error' || r.class === 'missing') return 'not_read';
  if (SETTLED_CLASSES.includes(r.class)) return 'verified';
  if (r.controller?.verified === true) return 'verified';
  if (r.class === 'pda_other') return 'inferred';
  return 'not_identified';
}

/** The key kind of an address whose curve check the caller's budget did not cover (Watch caps the checks of one
 *  invocation): the text says so instead of guessing. It sends the reader to a scan of that address: a scan of the
 *  program, mint or pool does not show a former authority, nor every authority of a stake pool. */
export const KIND_NOT_CHECKED = 'not_checked';

const KIND_TEXT = Object.freeze({
  single_key: 'one Ed25519 key (the address is its public key)',
  pda: 'a program-derived address (off the curve; no Ed25519 private key exists for it)',
  burned: 'a small-order address that no key can sign for',
  none: 'no authority',
  [KIND_NOT_CHECKED]: 'key kind not checked in this read; scan this address to see it',
});

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "3 are Ed25519 keys", plus program-derived, small-order and not-checked counts when there are any. */
function kindsText({ single_key = 0, pda = 0, burned = 0, [KIND_NOT_CHECKED]: notChecked = 0 }) {
  const parts = [`${plural(single_key, 'is an Ed25519 key', 'are Ed25519 keys')}`];
  if (pda) parts.push(plural(pda, 'is a program-derived address', 'are program-derived addresses'));
  if (burned) parts.push(plural(burned, 'is a small-order address', 'are small-order addresses'));
  if (notChecked) parts.push(`${notChecked} not checked`);
  return parts.join(', ');
}

/** An SPL Token multisig from splMultisigSummary: "SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys". */
export function splMultisigFacts(s) {
  const counts = { single_key: 0, pda: 0, burned: 0, [KIND_NOT_CHECKED]: 0 };
  for (const signer of s.signers) counts[signer.kind]++;
  const extra = [];
  if (counts.pda) extra.push(`${counts.pda} ${counts.pda === 1 ? 'a program-derived address' : 'program-derived addresses'}`);
  if (counts.burned) extra.push(`${counts.burned} ${counts.burned === 1 ? 'a small-order address' : 'small-order addresses'}`);
  if (counts[KIND_NOT_CHECKED]) extra.push(`${counts[KIND_NOT_CHECKED]} not checked`);
  const keys = `${counts.single_key} of them ${counts.single_key === 1 ? 'an Ed25519 key' : 'Ed25519 keys'}`;
  return `SPL Token multisig, ${s.m} of ${plural(s.n, 'signer', 'signers')}; ${[keys, ...extra].join(', ')}`;
}

/** A Squads v4 multisig from summarizeSquadsV4 (or a controller carrying the same fields): "5 of 10 members
 *  (10 can vote; 10 are Ed25519 keys), time lock 86400 s, no config authority". */
export function squadsFacts(s) {
  const config = s.config_authority
    ? `config authority ${s.config_authority.address} (${KIND_TEXT[s.config_authority.kind]}), which can change members, threshold and time lock without a member vote`
    : 'no config authority';
  return `${s.threshold} of ${plural(s.members, 'member', 'members')} (${s.voters} can vote; ${kindsText(s.member_kinds)}), time lock ${s.time_lock_seconds} s, ${config}`;
}

/** A Squads v3 multisig from summarizeSquadsV3 (or a controller carrying the same fields): "4 of 6 members
 *  (6 are Ed25519 keys); Squads v3 has no time lock". */
export function squadsV3Facts(s) {
  return `${s.threshold} of ${plural(s.members, 'member', 'members')} (${kindsText(s.member_kinds ?? {})}); Squads v3 has no time lock`;
}

/** A Coral multisig from summarizeCoral (or a controller carrying the same fields): "6 of 13 owners (13 are Ed25519
 *  keys); Coral has no time lock". */
export function coralFacts(s) {
  return `${s.threshold} of ${plural(s.members, 'owner', 'owners')} (${kindsText(s.member_kinds ?? {})}); Coral has no time lock`;
}

/** Key facts for an authority, without its evidence level:
 *  - a key kind from keyKind ('single_key', 'pda', 'burned'), KIND_NOT_CHECKED, or 'none' / null for no authority;
 *  - an SPL Token multisig from splMultisigSummary ({ type: 'spl_token', ... });
 *  - a Squads v4 vault: { type: 'squads_v4_vault', vault_index, multisig, ...summarizeSquadsV4(...) }.
 *  Throws a TypeError for anything else. */
export function keyFacts(kind) {
  if (kind === null || kind === undefined) return KIND_TEXT.none;
  if (typeof kind === 'string' && Object.hasOwn(KIND_TEXT, kind)) return KIND_TEXT[kind];
  if (kind?.type === 'spl_token') return splMultisigFacts(kind);
  if (kind?.type === 'squads_v4_vault') return `Squads v4 vault ${kind.vault_index} of ${kind.multisig}: ${squadsFacts(kind)}`;
  throw new TypeError('keyFacts: unknown kind');
}

const level = (name) => EVIDENCE_TEXT[name];

/** The controller line of a PDA authority. */
function controllerLine(r) {
  const c = r.controller ?? {};
  const derived = (from) => `(${level('verified')}: derived from ${from})`;
  if (r.class === 'squads_v4' && c.verified) {
    const lines = [
      c.vault_index === null || c.vault_index === undefined
        ? `Controller: Squads v4 multisig ${c.multisig}, the account itself (${level('verified')})`
        : `Controller: Squads v4 vault ${c.vault_index} of ${c.multisig} ${derived(c.multisig)}`,
    ];
    if (Number.isInteger(c.threshold)) lines.push(`${c.multisig}: ${squadsFacts(c)} (${level('verified')})`);
    return lines;
  }
  if (r.class === 'squads_v3' && c.verified) {
    const lines = [`Controller: Squads v3 authority ${c.authority_index} of ${c.multisig} ${derived(c.multisig)}`];
    if (Number.isInteger(c.threshold)) lines.push(`${c.multisig}: ${squadsV3Facts(c)} (${level('verified')})`);
    return lines;
  }
  if (r.class === 'spl_governance' && c.verified) {
    return c.via === 'native_treasury'
      ? [`Controller: SPL Governance native treasury of governance ${c.governance}, program ${c.program} ${derived(c.governance)}`]
      : [`Controller: SPL Governance governance account of program ${c.program} (${level('verified')})`];
  }
  if (r.class === 'pda_other' && c.verified) {
    if (c.multisig && Number.isInteger(c.threshold)) {
      return [`Controller: Coral multisig ${c.multisig}, ${c.threshold} of ${plural(c.members, 'owner', 'owners')} (${kindsText(c.member_kinds ?? {})}) ${derived(c.multisig)}`];
    }
    if (c.pool) return [`Controller: stake pool ${c.pool} of program ${c.program}, as its withdraw authority ${derived(c.pool)}`];
    return [`Controller: program ${c.program} (${level('verified')})`];
  }
  if (r.class === 'pda_other') {
    const candidates = Array.isArray(c.candidates) && c.candidates.length > 1 ? `; candidates: ${c.candidates.join(', ')}` : '';
    const how = c.evidence === 'account_owner' ? 'which owns its account' : 'which signed for it in the transactions read';
    return [`Controller: program ${c.program}, ${how}${candidates} (${level('inferred')})`];
  }
  return [`Controller: ${level('not_identified')}`];
}

/** Plain-fact lines for a classified authority (readiness.mjs's { address, class, controller, multisig, burned }
 *  shape), each ending with its evidence level. */
export function describeControl(r) {
  const lvl = evidenceLevel(r);
  if (lvl === 'not_read') return [`Authority: ${level('not_read')}`];
  switch (r.class) {
    case 'none':
      return r.burned && r.address ? [`${r.address}: ${KIND_TEXT.burned} (${level('verified')})`] : [`No authority (${level('verified')})`];
    case 'single_key':
      return [`${r.address}: ${KIND_TEXT.single_key} (${level('verified')})`];
    case 'spl_multisig':
      return [`${r.address}: ${splMultisigFacts(r.multisig)} (${level('verified')})`];
    case 'builtin':
      return [`Builtin program, changed by validator releases and feature activation, not by a key (${level('verified')})`];
    case 'closed':
      return [`Program closed: its ProgramData account no longer exists (${level('verified')})`];
    default: {
      const head = r.address && isAddress(r.address) ? [`${r.address}: ${KIND_TEXT[keyKind(r.address)]} (${level('verified')})`] : [];
      return [...head, ...controllerLine(r)];
    }
  }
}
