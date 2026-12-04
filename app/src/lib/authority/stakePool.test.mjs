import { describe, expect, it } from 'vitest';
import { getProgramDerivedAddress } from '@solana/kit';
import { addressBytes, findProgramAddress } from './keys.mjs';
import { STAKE_POOL_PROGRAMS } from './constants.mjs';
import { decodeStakePool, decodeStakePoolHead, STAKE_POOL_HEAD_LENGTH, summarizeStakePool, withdrawAuthorityPda } from './stakePool.mjs';
import { key, KEYS, stakePoolBytes } from './fixtures/vectors.mjs';

const fields = {
  manager: KEYS.singleKey, staker: KEYS.pda, depositAuthority: KEYS.burned, bump: 253, validatorList: key(4), reserveStake: key(5),
  poolMint: key(6), managerFeeAccount: key(7), tokenProgram: key(8),
};
const head = {
  accountType: 1, manager: KEYS.singleKey, staker: KEYS.pda, stakeDepositAuthority: KEYS.burned, stakeWithdrawBumpSeed: 253,
  validatorList: key(4), reserveStake: key(5), poolMint: key(6),
};

describe('stake pool head', () => {
  it('decodes every field up to token_program_id', () => {
    const bytes = stakePoolBytes(fields);
    expect(bytes).toHaveLength(STAKE_POOL_HEAD_LENGTH);
    expect(decodeStakePoolHead(bytes)).toEqual({ ...head, managerFeeAccount: key(7), tokenProgramId: key(8) });
    // A whole account carries totals, fees and the lockup after the head; they do not change the result.
    expect(decodeStakePoolHead(stakePoolBytes({ ...fields, tail: 353 }))).toEqual(decodeStakePoolHead(bytes));
  });

  it('decodes a slice that ends after pool_mint without the two later fields', () => {
    const bytes = stakePoolBytes(fields);
    expect(decodeStakePoolHead(bytes.slice(0, 194))).toEqual(head);
    expect(decodeStakePoolHead(bytes.slice(0, 257))).toEqual(head);
  });

  it('summarizes the manager, staker and deposit authority with their key kinds, as readiness.mjs does', () => {
    expect(summarizeStakePool(decodeStakePoolHead(stakePoolBytes(fields)))).toEqual({
      manager: { address: KEYS.singleKey, kind: 'single_key' },
      staker: { address: KEYS.pda, kind: 'pda' },
      stake_deposit_authority: { address: KEYS.burned, kind: 'burned' },
      pool_mint: key(6),
    });
  });

  it('refuses another account type, bytes that end before pool_mint, and input that is not bytes', () => {
    for (const accountType of [0, 2, 255]) expect(decodeStakePoolHead(stakePoolBytes({ ...fields, accountType }))).toBeNull();
    const bytes = stakePoolBytes(fields);
    for (let n = 0; n < 194; n++) expect(decodeStakePoolHead(bytes.slice(0, n))).toBeNull();
    for (const input of [undefined, null, [...bytes], { bytes }, 'AQ==']) expect(decodeStakePoolHead(input)).toBeNull();
  });
});

describe('decodeStakePool', () => {
  const SPL_STAKE_POOL = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';

  it('decodes the head of a pool owned by a listed program and names that program', () => {
    expect([...STAKE_POOL_PROGRAMS]).toEqual([SPL_STAKE_POOL]);
    expect(() => STAKE_POOL_PROGRAMS.add(key(9))).toThrow(TypeError);
    const bytes = stakePoolBytes({ ...fields, tail: 100 });
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes })).toEqual({ ...decodeStakePoolHead(bytes), program: SPL_STAKE_POOL });
  });

  it('refuses another owner unless the caller lists it, and anything decodeStakePoolHead refuses', () => {
    const bytes = stakePoolBytes(fields);
    expect(decodeStakePool({ owner: key(9), bytes })).toBeNull();
    expect(decodeStakePool({ owner: key(9), bytes }, new Set([key(9)]))).toMatchObject({ program: key(9), poolMint: key(6), stakeWithdrawBumpSeed: 253 });
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes }, new Set([key(9)]))).toBeNull();
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes: stakePoolBytes({ ...fields, accountType: 2 }) })).toBeNull();
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes: bytes.slice(0, 193) })).toBeNull();
    for (const account of [undefined, null, {}, { owner: SPL_STAKE_POOL }, { owner: SPL_STAKE_POOL, bytes: [...bytes] }]) expect(decodeStakePool(account)).toBeNull();
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes }, undefined)).not.toBeNull();
    expect(decodeStakePool({ owner: SPL_STAKE_POOL, bytes }, null)).toBeNull();
  });
});

describe('withdrawAuthorityPda', () => {
  it('derives [pool, "withdraw"] under the pool program, as @solana/kit does', async () => {
    const program = key(9);
    const pool = key(10);
    const pda = await withdrawAuthorityPda(program, pool);
    expect(pda).toBe((await findProgramAddress([addressBytes(pool), 'withdraw'], program))[0]);
    expect((await getProgramDerivedAddress({ programAddress: program, seeds: [addressBytes(pool), 'withdraw'] }))[0]).toBe(pda);
    expect(await withdrawAuthorityPda(key(11), pool)).not.toBe(pda);
  });

  it('rejects an argument that is not an address', async () => {
    await expect(withdrawAuthorityPda(key(9), 'not an address')).rejects.toThrow(TypeError);
    await expect(withdrawAuthorityPda('not an address', key(10))).rejects.toThrow(TypeError);
  });
});
