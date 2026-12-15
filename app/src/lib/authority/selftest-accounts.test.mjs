// The decoders on real mainnet bytes: the public accounts that readiness.mjs's --self-test names, recorded by
// scripts/record-authority-fixtures.mjs into fixtures/selftest-accounts.json. The expectations are the self-test's,
// hand-confirmed on 2026-11-07; the recording date is in the file. A later recording may need them updated when a
// multisig changes its settings.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, IMMUTABLE_LOADERS, LOADER_UPGRADEABLE, SQUADS_V3, SQUADS_V4, TOKEN_PROGRAM } from './constants.mjs';
import { base64ToBytes, maskBytes } from './bytes.mjs';
import { addressBytes, addrAt, findProgramAddress, keyKind } from './keys.mjs';
import { decodeProgramAccount, decodeProgramData, upgradeableKind } from './program.mjs';
import { decodeMintBase, decodeSplMultisig, MINT_KEEP, splMultisigSummary, tokenAccountType } from './token.mjs';
import {
  decodeSquadsV3, decodeSquadsV3Kept, decodeSquadsV4, decodeSquadsV4Kept, SQUADS_V3_KEEP, SQUADS_V4_KEEP, summarizeSquadsV3, summarizeSquadsV4, v3AuthorityPda, v4VaultPda,
} from './squads.mjs';
import { CORAL_KEEP, coralSignerFromNonce, coralSignerPda, decodeCoral, summarizeCoral } from './coral.mjs';
import { nativeTreasuryPda } from './governance.mjs';
import { decodeStakePoolHead, depositAuthorityPda, STAKE_POOL_KEEP, summarizeStakePool, withdrawAuthorityPda } from './stakePool.mjs';
import { keyFacts } from './evidence.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/selftest-accounts.json', import.meta.url), 'utf8'));

/** A recorded account as the decoders take it. */
function account(address) {
  const a = fixture.accounts[address];
  if (!a) throw new Error(`${address} is not in the recording`);
  return { ...a, bytes: base64ToBytes(a.data) };
}

/** Program id → the upgrade authority its ProgramData holds (self-test expectations). */
const UPGRADE_AUTHORITIES = {
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: null,
  KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD: 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW',
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz',
  GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw: 'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n',
  MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD: '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp',
  Vau1t6sLNxnzB7ZDsef8TLbPLfyZMYXH8WTNqUdm9g8: '5eosrve6LktMZgVNszYzebgmmC7BjLK8NoWyRQtcmGTF',
  jup6QF1sNDGpkkcu6F4qaFHcRBmnSS1VgyB4uFbBvNS: 'A4CcB3kdi3w4fJgAim4sdN8DvadZnN4R4PPbECQqz6j7',
  Ccip842gzYHhvdDkSyi2YVCoAWPbYJoApMFzSxQroE9C: 'GoFoFfEDgALWRTw5dSY3VZQSwbFpvBEhDv1sFAWzYpbf',
};

/** The recorded upgrade authority of a program, through its program account and ProgramData. */
function upgradeAuthority(programId) {
  const { programData } = decodeProgramAccount(account(programId).bytes);
  return decodeProgramData(account(programData).bytes).authority;
}

describe('recording', () => {
  it('holds only public self-test accounts read at finalized commitment', () => {
    expect(fixture.recorded_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fixture.rpc).toMatch(/^https:\/\/[^/?]+$/); // an origin, never a keyed URL
    const roles = Object.values(fixture.accounts).map((a) => a.role);
    expect(new Set(roles)).toEqual(new Set(['program', 'program_data', 'mint', 'spl_multisig', 'squads_v4', 'squads_v3', 'coral_multisig', 'stake_pool']));
    expect(roles).toHaveLength(27);
  });
});

describe('programs', () => {
  it('reads each upgrade authority from the program account and its ProgramData head', () => {
    for (const [programId, authority] of Object.entries(UPGRADE_AUTHORITIES)) {
      const program = account(programId);
      expect(program.owner, programId).toBe(LOADER_UPGRADEABLE);
      expect(program.executable).toBe(true);
      expect(upgradeableKind(program.bytes)).toBe('program');
      const { programData } = decodeProgramAccount(program.bytes);
      const pd = account(programData);
      expect(pd.role).toBe('program_data');
      expect(pd.bytes).toHaveLength(82); // the head slice Watch reads
      expect(pd.space).toBeGreaterThan(82);
      const decoded = decodeProgramData(pd.bytes);
      expect(decoded.authority, programId).toBe(authority);
      expect(typeof decoded.deploySlot).toBe('bigint');
      expect(decoded.deploySlot).toBeLessThanOrEqual(BigInt(pd.slot));
      if (authority) expect(keyKind(authority)).toBe('pda');
    }
    expect(decodeProgramAccount(account(TOKEN_PROGRAM).bytes).programData).toBe('3gvYRKWyXRR9xKWe1ZjPhLY5ZJRN7KDB4rFZFGoJfFk2');
  });

  it('an upgrade authority that is the native treasury of a governance under a fork\'s program id', async () => {
    const treasury = await nativeTreasuryPda('GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf', '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF');
    expect(treasury).toBe(upgradeAuthority('GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw'));
  });

  it('a program of an immutable loader is not a Program account', () => {
    const ata = account('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
    expect(IMMUTABLE_LOADERS.has(ata.owner)).toBe(true);
    expect(ata.executable).toBe(true);
    expect(decodeProgramAccount(ata.bytes)).toBeNull();
  });
});

describe('mints and SPL Token multisigs', () => {
  it('a mint whose authorities are 2-of-4 SPL Token multisigs of Ed25519 keys', () => {
    const mint = account('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    expect(tokenAccountType(mint)).toBe('mint');
    const base = decodeMintBase(mint.bytes);
    expect(base).toMatchObject({
      mintAuthority: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG', freezeAuthority: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar', decimals: 6, initialized: true,
    });
    for (const authority of [base.mintAuthority, base.freezeAuthority]) {
      const multisig = account(authority);
      expect(multisig.owner).toBe(TOKEN_PROGRAM);
      expect(tokenAccountType(multisig)).toBe('multisig');
      const decoded = decodeSplMultisig(multisig.bytes);
      expect(decoded).toMatchObject({ m: 2, n: 4, initialized: true });
      const summary = splMultisigSummary(decoded);
      expect(summary).toMatchObject({ m: 2, n: 4, exposed_signers: 4, keys_alone_reach_threshold: true });
      expect(keyFacts(summary)).toBe('SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys');
    }
  });

  it('a liquid staking mint whose authority is its stake pool\'s withdraw PDA, with no freeze authority', async () => {
    const mint = decodeMintBase(account('J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn').bytes);
    expect(mint).toMatchObject({ mintAuthority: '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS', freezeAuthority: null, decimals: 9 });
    const pool = account('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb');
    expect(pool.bytes[0]).toBe(1); // account_type StakePool
    expect(addrAt(pool.bytes, 162)).toBe('J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'); // pool_mint
    const [withdraw] = await findProgramAddress([addressBytes('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'), 'withdraw'], pool.owner);
    expect(withdraw).toBe(mint.mintAuthority);
  });

  it('the stake pool head: pool mint, token program, manager and the withdraw authority\'s bump', async () => {
    const poolAddress = 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb';
    const pool = account(poolAddress);
    expect(pool.owner).toBe('SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy');
    const d = decodeStakePoolHead(pool.bytes);
    expect(d).toMatchObject({ accountType: 1, poolMint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', tokenProgramId: TOKEN_PROGRAM });
    // The manager is the address that holds Jito Vault's upgrade authority in the same recording.
    expect(d.manager).toBe('5eosrve6LktMZgVNszYzebgmmC7BjLK8NoWyRQtcmGTF');
    expect(d.manager).toBe(upgradeAuthority('Vau1t6sLNxnzB7ZDsef8TLbPLfyZMYXH8WTNqUdm9g8'));
    const others = [d.staker, d.stakeDepositAuthority, d.validatorList, d.reserveStake, d.managerFeeAccount];
    expect(new Set([d.manager, d.poolMint, ...others]).size).toBe(7);
    for (const a of others) expect(keyKind(a)).toMatch(/^(single_key|pda)$/);
    const [withdraw, bump] = await findProgramAddress([addressBytes(poolAddress), 'withdraw'], pool.owner);
    expect(d.stakeWithdrawBumpSeed).toBe(bump);
    expect(await withdrawAuthorityPda(pool.owner, poolAddress)).toBe(withdraw);
    expect(withdraw).toBe('6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS');
    expect(withdraw).toBe(decodeMintBase(account(d.poolMint).bytes).mintAuthority);
    expect(summarizeStakePool(d)).toMatchObject({ manager: { address: d.manager, kind: keyKind(d.manager) }, pool_mint: d.poolMint });
  });

  it('the stake pool bytes Watch compares: the three authorities count, the totals and epoch fields do not', async () => {
    const poolAddress = 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb';
    const pool = account(poolAddress);
    const kept = maskBytes(pool.bytes, STAKE_POOL_KEEP);
    const { managerFeeAccount: _fee, tokenProgramId: _token, ...head } = decodeStakePoolHead(pool.bytes);
    expect(decodeStakePoolHead(kept.subarray(0, 194))).toEqual(head);
    const bumped = (offset) => {
      const bytes = pool.bytes.slice();
      bytes[offset] ^= 0x55;
      return maskBytes(bytes, STAKE_POOL_KEEP);
    };
    for (const offset of [1, 33, 65]) expect(bumped(offset), String(offset)).not.toEqual(kept);
    // total_lamports, pool_token_supply, last_update_epoch, and where this pool holds last_epoch_pool_token_supply and
    // last_epoch_total_lamports: every byte that differed between this recording and a read on 15 December 2026 is in
    // one of those five fields.
    for (const offset of [258, 266, 274, 419, 427]) expect(bumped(offset), String(offset)).toEqual(kept);
    // This pool holds a stake deposit authority of its own, not the default one.
    expect(head.stakeDepositAuthority).not.toBe(await depositAuthorityPda(pool.owner, poolAddress));
  });

  it('a mint whose authority is a program-derived address', () => {
    const mint = decodeMintBase(account('DEkqHyPN7GMRJ5cArtQFAWefqbZb33Hyf6s5iCwjEonT').bytes);
    expect(mint).toMatchObject({ mintAuthority: '4x3oQtX4MhjTKGBeXDZbtTSLZ9cUWo5waN2UChAuthtS', freezeAuthority: null, initialized: true });
    expect(keyKind(mint.mintAuthority)).toBe('pda');
  });

  it('the mint fingerprint drops the supply and keeps the authorities', () => {
    const bytes = account('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v').bytes;
    const masked = maskBytes(bytes, MINT_KEEP);
    expect(decodeMintBase(masked)).toEqual({ ...decodeMintBase(bytes), supply: 0n });
  });
});

describe('multisigs', () => {
  it('a Squads v4 multisig, 5 of 10 with a 86,400 s time lock, whose vault 0 is a program\'s upgrade authority', async () => {
    const ms = '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM';
    const d = decodeSquadsV4(account(ms));
    expect(summarizeSquadsV4(d)).toEqual({
      threshold: 5, time_lock_seconds: 86400, members: 10, voters: 10, member_kinds: { single_key: 10, pda: 0, burned: 0 }, config_authority: null,
    });
    expect(d.rentCollector).toBeNull();
    expect(await v4VaultPda(ms, 0)).toBe(upgradeAuthority('KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD'));
    expect(keyFacts({ type: 'squads_v4_vault', vault_index: 0, multisig: ms, ...summarizeSquadsV4(d) })).toBe(
      `Squads v4 vault 0 of ${ms}: 5 of 10 members (10 can vote; 10 are Ed25519 keys), time lock 86400 s, no config authority`,
    );
  });

  it('a second Squads v4 multisig whose vault 0 is another program\'s upgrade authority', async () => {
    const ms = '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg';
    const d = decodeSquadsV4(account(ms));
    expect(d).not.toBeNull();
    expect(d.members.length).toBeGreaterThanOrEqual(d.threshold);
    expect(await v4VaultPda(ms, 0)).toBe(upgradeAuthority('jup6QF1sNDGpkkcu6F4qaFHcRBmnSS1VgyB4uFbBvNS'));
  });

  it('the Squads v4 fingerprint ignores the transaction indices and still decodes', () => {
    for (const ms of ['6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM', '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg']) {
      const a = account(ms);
      const bumped = a.bytes.slice();
      bumped[78]++; // transaction_index
      expect(maskBytes(bumped, SQUADS_V4_KEEP)).toEqual(maskBytes(a.bytes, SQUADS_V4_KEEP));
      const kept = decodeSquadsV4Kept(maskBytes(a.bytes, SQUADS_V4_KEEP));
      expect(summarizeSquadsV4({ ...kept })).toEqual(summarizeSquadsV4(decodeSquadsV4(a)));
    }
  });

  it('a Squads v3 multisig, 4 of 6, whose authority 1 is a program\'s upgrade authority', async () => {
    const ms = 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ';
    const a = account(ms);
    expect(a.owner).toBe(SQUADS_V3);
    const d = decodeSquadsV3(a);
    expect(summarizeSquadsV3(d)).toMatchObject({ threshold: 4, members: 6 });
    expect(d.authorityIndex).toBeGreaterThanOrEqual(1);
    expect(await v3AuthorityPda(ms, 1)).toBe(upgradeAuthority('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'));
    expect(await v3AuthorityPda(ms, 1)).toBe('AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz');
  });

  it('the Squads v3 fingerprint ignores the transaction index and still decodes', () => {
    const a = account('BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ');
    const bumped = a.bytes.slice();
    bumped[12]++; // transaction_index
    expect(maskBytes(bumped, SQUADS_V3_KEEP)).toEqual(maskBytes(a.bytes, SQUADS_V3_KEEP));
    const { transactionIndex: _t, ...rest } = decodeSquadsV3(a);
    const kept = decodeSquadsV3Kept(maskBytes(a.bytes, SQUADS_V3_KEEP));
    expect(kept).toEqual(rest);
    expect(summarizeSquadsV3(kept)).toEqual(summarizeSquadsV3(decodeSquadsV3(a)));
  });

  it('a Coral multisig shares the Squads v4 discriminator and is refused by the Squads decoder', async () => {
    const ms = 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed';
    const coral = account(ms);
    expect(coral.owner).toBe(CORAL_MULTISIG);
    expect(decodeSquadsV4(coral)).toBeNull();
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: coral.bytes })).toBeNull();
    // Coral layout: owners Vec<Pubkey> @8, then threshold u64 (6 of 13 in the self-test).
    const owners = new DataView(coral.bytes.buffer, coral.bytes.byteOffset).getUint32(8, true);
    expect(owners).toBe(13);
    expect(new DataView(coral.bytes.buffer, coral.bytes.byteOffset).getBigUint64(12 + 32 * owners, true)).toBe(6n);
    const [signer] = await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG);
    expect(signer).toBe(upgradeAuthority('MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD'));
  });

  it('a Coral multisig, 6 of 13, whose signer PDA from its stored nonce is a program\'s upgrade authority', async () => {
    const ms = 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed';
    const coral = account(ms);
    const d = decodeCoral(coral);
    const summary = summarizeCoral(d);
    expect(summary).toMatchObject({ threshold: 6, members: 13 });
    expect(Object.values(summary.member_kinds).reduce((a, b) => a + b, 0)).toBe(13);
    expect(new Set(d.owners).size).toBe(13);
    expect(decodeCoral({ owner: SQUADS_V4, bytes: coral.bytes })).toBeNull();
    const signer = await coralSignerFromNonce(ms, d.nonce);
    expect(signer).toBe('551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp');
    expect(signer).toBe(upgradeAuthority('MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD'));
    // readiness.mjs derives the highest bump (coralSignerPda); the stored nonce is that bump here.
    expect(await coralSignerPda(ms)).toBe(signer);
    expect(await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG)).toEqual([signer, d.nonce]);
    expect(decodeCoral({ ...coral, bytes: maskBytes(coral.bytes, CORAL_KEEP) })).toEqual(d);
  });
});
