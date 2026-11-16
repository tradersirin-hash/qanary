// The PDAs that readiness.mjs's --self-test confirmed by hand on 2026-11-07, derived offline.
import { describe, expect, it } from 'vitest';
import { getProgramDerivedAddress } from '@solana/kit';
import { CORAL_MULTISIG, SPL_GOVERNANCE, SQUADS_V4 } from './constants.mjs';
import { addressBytes, derivedIndexFinder, findProgramAddress } from './keys.mjs';
import { v3AuthorityPda, v4VaultPda } from './squads.mjs';
import { coralSignerFromNonce, coralSignerPda } from './coral.mjs';
import { nativeTreasuryPda } from './governance.mjs';
import { withdrawAuthorityPda } from './stakePool.mjs';

const STAKE_POOL_PROGRAM = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
const GOVERNANCE_FORK = 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf';
const BOUNTY_PROGRAM = 'HhrtGaEUk6Tar4cdCHkgTZj7jY5YXha4wjfdm8EteXRV';
const CANARY = 'DDNM18i4XcRS2n2Uwh8BaYQcJhJZBz4hRjK4pyZbbq1Q';

describe('self-test PDAs', () => {
  it('Squads v4 vault 0 of two multisigs', async () => {
    expect(await v4VaultPda('6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM', 0)).toBe('GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW');
    expect(await v4VaultPda('5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg', 0)).toBe('A4CcB3kdi3w4fJgAim4sdN8DvadZnN4R4PPbECQqz6j7');
  });

  it('Squads v3 authority index 1', async () => {
    expect(await v3AuthorityPda('BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ', 1)).toBe('AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz');
  });

  it('the Coral multisig signer [multisig, nonce]', async () => {
    const ms = 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed';
    const [pda, bump] = await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG); // as readiness.mjs derives it
    expect(pda).toBe('551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp');
    expect(await coralSignerPda(ms)).toBe(pda);
    expect(await coralSignerFromNonce(ms, bump)).toBe(pda);
    expect((await getProgramDerivedAddress({ programAddress: CORAL_MULTISIG, seeds: [addressBytes(ms)] }))[0]).toBe(pda);
  });

  it('the stake pool withdraw authority [pool, "withdraw"]', async () => {
    const [pda] = await findProgramAddress([addressBytes('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'), 'withdraw'], STAKE_POOL_PROGRAM);
    expect(pda).toBe('6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS');
    expect(await withdrawAuthorityPda(STAKE_POOL_PROGRAM, 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb')).toBe(pda);
  });

  it('the SPL Governance native treasury ["native-treasury", governance]', async () => {
    const [pda] = await findProgramAddress(['native-treasury', addressBytes('6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF')], GOVERNANCE_FORK);
    expect(pda).toBe('HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n');
    expect(await nativeTreasuryPda(GOVERNANCE_FORK, '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF')).toBe(pda);
    // The governance program id matters: the fork's id, not SPL Governance's own.
    expect(await nativeTreasuryPda(SPL_GOVERNANCE, '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF')).not.toBe(pda);
  });

  it('the bounty canary ["canary"], as kit derives it', async () => {
    expect(await findProgramAddress(['canary'], BOUNTY_PROGRAM)).toEqual([CANARY, 255]);
    expect((await getProgramDerivedAddress({ programAddress: BOUNTY_PROGRAM, seeds: ['canary'] }))[0]).toBe(CANARY);
  });
});

describe('derivedIndexFinder', () => {
  const multisig = '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM';

  it('finds a vault index within maxIndex (inclusive) and reuses its derivations', async () => {
    const cache = new Map();
    let derivations = 0;
    const derive = (i) => {
      derivations++;
      return v4VaultPda(multisig, i);
    };
    const find = derivedIndexFinder({ maxIndex: 3, cache });
    expect(await find(`v4:${multisig}`, derive, 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW')).toBe(0);
    expect(derivations).toBe(1);
    const vault2 = await v4VaultPda(multisig, 2);
    expect(await find(`v4:${multisig}`, derive, vault2)).toBe(2);
    expect(derivations).toBe(3);
    // Not among vaults 0..3: every index is tried once, and a second search derives nothing new.
    expect(await find(`v4:${multisig}`, derive, SQUADS_V4)).toBe(-1);
    expect(derivations).toBe(4);
    expect(await find(`v4:${multisig}`, derive, SQUADS_V4)).toBe(-1);
    expect(derivations).toBe(4);
    expect(cache.get(`v4:${multisig}`)).toHaveLength(4);
  });

  it('takes a highest index per search, which replaces maxIndex for that search only', async () => {
    let derivations = 0;
    const derive = async (i) => {
      derivations++;
      return `pda${i}`;
    };
    const find = derivedIndexFinder({ maxIndex: 1 });
    expect(await find('k', derive, 'pda3')).toBe(-1);
    expect(derivations).toBe(2);
    expect(await find('k', derive, 'pda3', 3)).toBe(3);
    expect(derivations).toBe(4);
    expect(await find('k', derive, 'pda0', 0)).toBe(0);
    expect(await find('k', derive, 'pda1', 0)).toBe(-1);
    expect(derivations).toBe(4);
  });

  it('keeps each finder\'s derivations to itself unless a cache is shared', async () => {
    let derivations = 0;
    const derive = async (i) => {
      derivations++;
      return `pda${i}`;
    };
    await derivedIndexFinder({ maxIndex: 1 })('k', derive, 'pda1');
    await derivedIndexFinder({ maxIndex: 1 })('k', derive, 'pda1');
    expect(derivations).toBe(4);
  });
});
