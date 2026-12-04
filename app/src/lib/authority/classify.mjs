// Controllers of program-derived addresses: what a read account is as a controller (Squads v4, Squads v3, Coral,
// SPL Governance, stake pool), how a controller signs as an address (exact derivations only), which accounts of a
// history candidate are worth reading, every address a scanned controller signs as, and the fewest Ed25519 member
// keys that can act. No RPC and no prose: results are facts and codes, and the caller words them.
// Nothing here throws: input that does not fit gives null or [].

import { CORAL_MULTISIG, DISC, GOVERNANCE_ACCOUNT_TYPES, GOVERNANCE_PROGRAMS, PLUMBING, SQUADS_V3, SQUADS_V4, STAKE_POOL_PROGRAMS } from './constants.mjs';
import { bytesToHex, isBytes } from './bytes.mjs';
import { addressBytes, createProgramAddress, derivedIndexFinder, isAddress, keyKind } from './keys.mjs';
import { decodeSquadsV3, decodeSquadsV4, SQUADS_PERMISSIONS, v3AuthorityPda, v4VaultPda } from './squads.mjs';
import { coralSignerFromNonce, decodeCoral } from './coral.mjs';
import { decodeGovernance, nativeTreasuryPda } from './governance.mjs';
import { decodeStakePool, withdrawAuthorityPda } from './stakePool.mjs';

/** The highest Squads v4 vault index: the index is one byte of the vault's seeds. */
const MAX_VAULT_INDEX = 255;

const member = (address, permissions) => ({ address, kind: keyKind(address), ...permissions });
const ALL = Object.freeze({ initiate: true, vote: true, execute: true });
const maskPermissions = (mask) => ({
  initiate: (mask & SQUADS_PERMISSIONS.initiate) !== 0,
  vote: (mask & SQUADS_PERMISSIONS.vote) !== 0,
  execute: (mask & SQUADS_PERMISSIONS.execute) !== 0,
});
const keyOf = (address) => ({ address, kind: keyKind(address) });

/**
 * What an account read at `address` is as a controller, or null: for anything else, for bytes that are null or not
 * a Uint8Array, and when a decoder refuses the bytes. Never throws.
 * - owner Squads v4 and decodeSquadsV4 → { type: 'squads_v4', program, multisig, threshold, timeLockSeconds,
 *   configAuthority: { address, kind: 'single_key' | 'pda' | 'burned' } | null, members }. null when all zeros,
 *   Squads v4's "no config authority": config changes then take a member vote. Any other key, a small-order one
 *   ('burned') included, must sign every config change; no key can sign for a burned one, so that config never
 *   changes.
 * - owner Squads v3 and decodeSquadsV3 → { type: 'squads_v3', program, multisig, threshold, authorityIndex, members }
 * - owner Coral and decodeCoral → { type: 'coral', program, multisig, threshold, nonce, ownerSetSeqno, members }
 * - decodeGovernance(account, governancePrograms) → { type: 'governance', program, governance, accountType, realm,
 *   governedAccount, listed } (listed: the program is in GOVERNANCE_PROGRAMS)
 * - decodeStakePool(account, stakePoolPrograms) → { type: 'stake_pool', program, pool, manager, staker,
 *   depositAuthority (each { address, kind }), poolMint, withdrawBump }
 * members: [{ address, kind: 'single_key' | 'pda' | 'burned', initiate, vote, execute }]. Squads v4 members carry
 * their permission mask; every Squads v3 member and Coral owner can do all three.
 */
export function controllerOfAccount(address, account, { governancePrograms = GOVERNANCE_PROGRAMS, stakePoolPrograms = STAKE_POOL_PROGRAMS } = {}) {
  try {
    if (!isAddress(address) || !account || typeof account !== 'object' || !isBytes(account.bytes)) return null;
    const { owner } = account;
    if (owner === SQUADS_V4) {
      const d = decodeSquadsV4(account);
      if (!d) return null;
      const config = d.configAuthority === null ? null : keyOf(d.configAuthority);
      return {
        type: 'squads_v4', program: SQUADS_V4, multisig: address, threshold: d.threshold, timeLockSeconds: d.timeLockSeconds, configAuthority: config,
        members: d.members.map((m) => member(m.key, maskPermissions(m.mask))),
      };
    }
    if (owner === SQUADS_V3) {
      const d = decodeSquadsV3(account);
      if (!d) return null;
      return { type: 'squads_v3', program: SQUADS_V3, multisig: address, threshold: d.threshold, authorityIndex: d.authorityIndex, members: d.keys.map((k) => member(k, ALL)) };
    }
    if (owner === CORAL_MULTISIG) {
      const d = decodeCoral(account);
      if (!d) return null;
      return {
        type: 'coral', program: CORAL_MULTISIG, multisig: address, threshold: d.threshold, nonce: d.nonce, ownerSetSeqno: d.ownerSetSeqno,
        members: d.owners.map((k) => member(k, ALL)),
      };
    }
    const governance = decodeGovernance(account, governancePrograms);
    if (governance) {
      const { program, accountType, realm, governedAccount } = governance;
      return { type: 'governance', program, governance: address, accountType, realm, governedAccount, listed: GOVERNANCE_PROGRAMS.has(program) };
    }
    const pool = decodeStakePool(account, stakePoolPrograms);
    if (pool) {
      return {
        type: 'stake_pool', program: pool.program, pool: address, manager: keyOf(pool.manager), staker: keyOf(pool.staker),
        depositAuthority: keyOf(pool.stakeDepositAuthority), poolMint: pool.poolMint, withdrawBump: pool.stakeWithdrawBumpSeed,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** The controller type that a head read shows, from the owner and the first bytes, or null: Squads v4 with the v4
 *  Multisig discriminator, Squads v3 with the v3 Ms discriminator, Coral with the Multisig discriminator, an owner in
 *  governancePrograms with byte 0 in GOVERNANCE_ACCOUNT_TYPES, an owner in stakePoolPrograms with byte 0 = 1
 *  (StakePool). Needs at least 8 bytes. A match only says which account to read in full; controllerOfAccount
 *  decides. Never throws. */
export function controllerTypeOfHead(account, { governancePrograms = GOVERNANCE_PROGRAMS, stakePoolPrograms = STAKE_POOL_PROGRAMS } = {}) {
  const { owner, bytes } = account ?? {};
  if (typeof owner !== 'string' || !isBytes(bytes) || bytes.length < 8) return null;
  const disc = bytesToHex(bytes.subarray(0, 8));
  if (owner === SQUADS_V4) return disc === DISC.squadsV4Multisig ? 'squads_v4' : null;
  if (owner === SQUADS_V3) return disc === DISC.squadsV3Ms ? 'squads_v3' : null;
  if (owner === CORAL_MULTISIG) return disc === DISC.squadsV4Multisig ? 'coral' : null;
  if (governancePrograms?.has?.(owner) && GOVERNANCE_ACCOUNT_TYPES.has(bytes[0])) return 'governance';
  if (stakePoolPrograms?.has?.(owner) && bytes[0] === 1) return 'stake_pool';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Derivations. Each goes through `findIndex` (derivedIndexFinder's search, `(key, derive, target, max)`), so a run
// derives each address once and can count what it derives. Single addresses are searched as index 0 of their key.

const vaultsOf = (multisig) => (i) => v4VaultPda(multisig, i);
/** Squads v3 signs as the multisig itself for index 0, never as the derived index-0 PDA, which is left out. */
const authoritiesOf = (multisig) => (i) => (i === 0 ? null : v3AuthorityPda(multisig, i));
/** The withdraw authority a pool's stored bump gives: createProgramAddress([pool, "withdraw", bump]). */
const poolWithdrawAuthority = (facts) =>
  (Number.isInteger(facts.withdrawBump) && facts.withdrawBump >= 0 && facts.withdrawBump <= 255
    ? createProgramAddress([addressBytes(facts.pool), 'withdraw', Uint8Array.of(facts.withdrawBump)], facts.program)
    : null);

/** Keys of the finder's cache: one list per multisig, one entry per single derivation. */
const CACHE_KEYS = Object.freeze({
  v4: (multisig) => `v4:${multisig}`,
  v3: (multisig) => `v3:${multisig}`,
  coral: (multisig, nonce) => `coral:${multisig}:${nonce}`,
  treasury: (program, governance) => `treasury:${program}:${governance}`,
  withdraw: (program, pool) => `withdraw:${program}:${pool}`,
  poolBump: (program, pool, bump) => `pool:${program}:${pool}:${bump}`,
});

/** True when the one address `derive()` gives is `target`. */
const derivesTo = async (findIndex, key, derive, target) => (await findIndex(key, () => derive(), target, 0)) === 0;

/** A finder for callers that pass none: its cache lives only as long as the call. */
const ownFinder = () => derivedIndexFinder({ maxIndex: MAX_VAULT_INDEX });

/**
 * How the controller in `facts` (from controllerOfAccount) signs as `target`, by exact derivation; null when it
 * does not. Never throws: a derivation error gives null.
 * - squads_v4: target is not the multisig, and vault index i in 0..maxIndex (at most 255) has v4VaultPda = target
 *   → { role: 'vault', index: i }.
 * - squads_v3: i in 1..v3MaxIndex with v3AuthorityPda = target → { role: 'authority', index: i }. The multisig itself
 *   gives null: it is authority 0, which the program signs as only to run the multisig's own instructions. The
 *   derived index-0 PDA is never accepted either.
 * - coral: coralSignerFromNonce(multisig, the stored nonce) = target → { role: 'signer', index: null }.
 * - governance: target = the governance account → { role: 'governance', index: null }; its native treasury =
 *   target → { role: 'treasury', index: null }.
 * - stake_pool: createProgramAddress([pool, "withdraw", stored bump]) = target → { role: 'withdraw_authority',
 *   index: null }.
 * `findIndex` is the run's cached index search; by default each call gets its own.
 */
export async function signsAs(facts, target, { findIndex = ownFinder(), maxIndex = MAX_VAULT_INDEX, v3MaxIndex = 63 } = {}) {
  try {
    if (!facts || typeof target !== 'string') return null;
    switch (facts.type) {
      case 'squads_v4': {
        if (target === facts.multisig) return null;
        const i = await findIndex(CACHE_KEYS.v4(facts.multisig), vaultsOf(facts.multisig), target, Math.min(maxIndex, MAX_VAULT_INDEX));
        return i >= 0 ? { role: 'vault', index: i } : null;
      }
      case 'squads_v3': {
        if (target === facts.multisig) return null;
        const i = await findIndex(CACHE_KEYS.v3(facts.multisig), authoritiesOf(facts.multisig), target, v3MaxIndex);
        return i >= 1 ? { role: 'authority', index: i } : null;
      }
      case 'coral':
        return (await derivesTo(findIndex, CACHE_KEYS.coral(facts.multisig, facts.nonce), () => coralSignerFromNonce(facts.multisig, facts.nonce), target))
          ? { role: 'signer', index: null }
          : null;
      case 'governance':
        if (target === facts.governance) return { role: 'governance', index: null };
        return (await derivesTo(findIndex, CACHE_KEYS.treasury(facts.program, facts.governance), () => nativeTreasuryPda(facts.program, facts.governance), target))
          ? { role: 'treasury', index: null }
          : null;
      case 'stake_pool':
        return (await derivesTo(findIndex, CACHE_KEYS.poolBump(facts.program, facts.pool, facts.withdrawBump), () => poolWithdrawAuthority(facts), target))
          ? { role: 'withdraw_authority', index: null }
          : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * The accounts worth reading for one history candidate (transactionCandidates): those from which `target` derives.
 * Nothing is read here. Never throws: a derivation error drops that account.
 * - squads_v4: the vault search runs 0..maxVaultIndex for an instruction candidate and 0..sameTxIndices - 1 for a
 *   same-transaction one → [{ account: multisig, type }] when a vault is target.
 * - squads_v3: derived authorities 1..v3MaxIndex (instruction) or 1..sameTxIndices - 1 (same transaction).
 * - coral: always [{ account: multisig, type }]: the nonce stored in the account decides (signsAs).
 * - governance: each distinct address x of the candidate's accounts (not target) whose native treasury under the
 *   candidate's program is target → { account: x, type, program }.
 * - stake_pool: each distinct address x of the accounts (not target, not the program, outside PLUMBING) whose
 *   withdraw authority [x, "withdraw"] under the program is target → { account: x, type, program }.
 * A multisig that is target itself gives []: its own account answers that (controllerOfAccount).
 */
export async function candidateAccounts(candidate, target, { findIndex = ownFinder(), maxVaultIndex = MAX_VAULT_INDEX, sameTxIndices = 16, v3MaxIndex = 63 } = {}) {
  if (!candidate || typeof candidate !== 'object' || typeof target !== 'string') return [];
  const { type } = candidate;
  const sameTx = candidate.source !== 'instruction';
  try {
    if (type === 'squads_v4' || type === 'squads_v3' || type === 'coral') {
      const multisig = candidate.multisig;
      if (!isAddress(multisig) || multisig === target) return [];
      if (type === 'coral') return [{ account: multisig, type }];
      if (type === 'squads_v4') {
        const max = Math.min(sameTx ? sameTxIndices - 1 : maxVaultIndex, MAX_VAULT_INDEX);
        return (await findIndex(CACHE_KEYS.v4(multisig), vaultsOf(multisig), target, max)) >= 0 ? [{ account: multisig, type }] : [];
      }
      const max = sameTx ? sameTxIndices - 1 : v3MaxIndex;
      return (await findIndex(CACHE_KEYS.v3(multisig), authoritiesOf(multisig), target, max)) >= 1 ? [{ account: multisig, type }] : [];
    }
  } catch {
    return [];
  }
  if (type !== 'governance' && type !== 'stake_pool') return [];
  const { program } = candidate;
  if (!isAddress(program) || !Array.isArray(candidate.accounts)) return [];
  const out = [];
  for (const x of new Set(candidate.accounts)) {
    if (!isAddress(x) || x === target) continue;
    if (type === 'stake_pool' && (x === program || PLUMBING.has(x))) continue;
    try {
      const derived = type === 'governance'
        ? await derivesTo(findIndex, CACHE_KEYS.treasury(program, x), () => nativeTreasuryPda(program, x), target)
        : await derivesTo(findIndex, CACHE_KEYS.withdraw(program, x), () => withdrawAuthorityPda(program, x), target);
      if (derived) out.push({ account: x, type, program });
    } catch {
      // A derivation that fails is no match.
    }
  }
  return out;
}

/**
 * Every address a scanned controller signs as: Squads v4 vaults 0..vaults - 1; Squads v3 the multisig itself
 * (role 'self', index 0: only for the multisig's own instructions) and authorities 1..v3Authorities; the Coral signer
 * from its stored nonce (left out when the nonce gives no program-derived address); the governance account and its
 * native treasury; the pool's withdraw authority from its stored bump (left out likewise). Each entry is
 * { role, index: number | null, address }.
 * Never throws: [] when a derivation fails.
 */
export async function signerAddresses(facts, { vaults = 4, v3Authorities = 4 } = {}) {
  try {
    const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => from + k);
    switch (facts?.type) {
      case 'squads_v4':
        return await Promise.all(range(0, Math.min(vaults, MAX_VAULT_INDEX + 1) - 1).map(async (i) => ({ role: 'vault', index: i, address: await v4VaultPda(facts.multisig, i) })));
      case 'squads_v3':
        return [
          { role: 'self', index: 0, address: facts.multisig },
          ...(await Promise.all(range(1, v3Authorities).map(async (i) => ({ role: 'authority', index: i, address: await v3AuthorityPda(facts.multisig, i) })))),
        ];
      case 'coral': {
        const address = await coralSignerFromNonce(facts.multisig, facts.nonce);
        return address ? [{ role: 'signer', index: null, address }] : [];
      }
      case 'governance':
        return [
          { role: 'governance', index: null, address: facts.governance },
          { role: 'treasury', index: null, address: await nativeTreasuryPda(facts.program, facts.governance) },
        ];
      case 'stake_pool': {
        const address = await poolWithdrawAuthority(facts);
        return address ? [{ role: 'withdraw_authority', index: null, address }] : [];
      }
      default:
        return [];
    }
  } catch {
    return [];
  }
}

/**
 * The fewest distinct Ed25519 members that together can propose, approve and execute a transaction of a Squads v4,
 * Squads v3 or Coral controller; null when its Ed25519 members cannot do it alone, and for governance and stake
 * pools. A Squads v4 config authority is not counted here.
 * With E the distinct members of kind 'single_key' (a repeated address counts once, with every permission it holds),
 * V, I and X those that can vote, initiate and execute, and t the threshold:
 * 1. t not an integer >= 1, |V| < t, I empty or X empty → null.
 * 2. V∩I∩X not empty, or t >= 2 with V∩I and V∩X both not empty → t.
 * 3. E∩I∩X not empty, or V∩I or V∩X not empty → t + 1.
 * 4. Otherwise → t + 2.
 * Squads v3 and Coral members hold all three, so the result is t whenever at least t of them are Ed25519 keys.
 */
export function memberKeysToAct(facts) {
  if (!facts || !['squads_v4', 'squads_v3', 'coral'].includes(facts.type) || !Array.isArray(facts.members)) return null;
  const t = facts.threshold;
  if (!Number.isInteger(t) || t < 1) return null;
  const byAddress = new Map();
  for (const m of facts.members) {
    if (!m || m.kind !== 'single_key' || typeof m.address !== 'string') continue;
    const held = byAddress.get(m.address) ?? { initiate: false, vote: false, execute: false };
    byAddress.set(m.address, { initiate: held.initiate || m.initiate === true, vote: held.vote || m.vote === true, execute: held.execute || m.execute === true });
  }
  const e = [...byAddress.values()];
  const voters = e.filter((m) => m.vote);
  if (voters.length < t || !e.some((m) => m.initiate) || !e.some((m) => m.execute)) return null;
  const voterInitiates = voters.some((m) => m.initiate);
  const voterExecutes = voters.some((m) => m.execute);
  if (voters.some((m) => m.initiate && m.execute) || (t >= 2 && voterInitiates && voterExecutes)) return t;
  if (e.some((m) => m.initiate && m.execute) || voterInitiates || voterExecutes) return t + 1;
  return t + 2;
}
