// SPL stake pool (and its forks, such as Sanctum's): the head of a StakePool account, its summary in readiness.mjs's
// row shape, and the withdraw authority, which is also the mint authority of the pool's token.

import { STAKE_POOL_PROGRAMS } from './constants.mjs';
import { isBytes } from './bytes.mjs';
import { addressBytes, addrAt, findProgramAddress, keyKind } from './keys.mjs';

/** AccountType of the stake pool program (program/src/state.rs): 0 uninitialized, 1 StakePool, 2 ValidatorList. */
const STAKE_POOL = 1;
/** Bytes up to the end of pool_mint: what readiness.mjs requires. */
const POOL_MINT_END = 194;
/** Bytes up to the end of token_program_id: every field decodeStakePoolHead returns, so a head slice of this length
 *  is enough. */
export const STAKE_POOL_HEAD_LENGTH = 258;

/** `StakePool` (Borsh), github.com/solana-program/stake-pool, program/src/state.rs: account_type u8 (1 = StakePool) |
 *  manager 32 | staker 32 | stake_deposit_authority 32 | stake_withdraw_bump_seed u8 | validator_list 32 |
 *  reserve_stake 32 | pool_mint 32 | manager_fee_account 32 | token_program_id 32, then totals, fees and the lockup,
 *  which are not read here. The manager sets fees and the staker; the staker moves stake between validators.
 *  stake_withdraw_bump_seed is the bump of the withdraw authority PDA.
 *  Null unless account_type is 1, and when the bytes end before pool_mint does (194 bytes, as readiness.mjs
 *  requires); managerFeeAccount and tokenProgramId are present only when the bytes reach 258. Forks share the layout
 *  under other program ids, so the owner check is the caller's: the account must belong to the program whose
 *  withdraw authority PDA it is. */
export function decodeStakePoolHead(bytes) {
  if (!isBytes(bytes) || bytes.length < POOL_MINT_END || bytes[0] !== STAKE_POOL) return null;
  return {
    accountType: bytes[0],
    manager: addrAt(bytes, 1),
    staker: addrAt(bytes, 33),
    stakeDepositAuthority: addrAt(bytes, 65),
    stakeWithdrawBumpSeed: bytes[97],
    validatorList: addrAt(bytes, 98),
    reserveStake: addrAt(bytes, 130),
    poolMint: addrAt(bytes, 162),
    ...(bytes.length >= STAKE_POOL_HEAD_LENGTH ? { managerFeeAccount: addrAt(bytes, 194), tokenProgramId: addrAt(bytes, 226) } : {}),
  };
}

/** A stake pool account: its owner in `programs` (a Set, by default the SPL stake pool program alone) and
 *  decodeStakePoolHead of its bytes, plus `program`, the owner. Never throws: null for anything else. */
export function decodeStakePool(account, programs = STAKE_POOL_PROGRAMS) {
  const { owner, bytes } = account ?? {};
  if (typeof owner !== 'string' || !programs?.has?.(owner)) return null;
  const head = decodeStakePoolHead(bytes);
  return head ? { ...head, program: owner } : null;
}

/** A decoded stake pool in readiness.mjs's controller fields: the manager, staker and deposit authority with their
 *  key kinds, and the pool mint. */
export function summarizeStakePool(d) {
  const key = (address) => ({ address, kind: keyKind(address) });
  return { manager: key(d.manager), staker: key(d.staker), stake_deposit_authority: key(d.stakeDepositAuthority), pool_mint: d.poolMint };
}

/** The withdraw authority of a stake pool: PDA [pool, "withdraw"] of the pool program (program/src/lib.rs,
 *  AUTHORITY_WITHDRAW). It is also the mint authority of the pool's token. Rejects with a TypeError if either is
 *  not an address. */
export async function withdrawAuthorityPda(program, pool) {
  return (await findProgramAddress([addressBytes(pool), 'withdraw'], program))[0];
}
