import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, SQUADS_V3, SQUADS_V4 } from './constants.mjs';
import { coralFacts, describeControl, EVIDENCE_TEXT, evidenceLevel, KIND_NOT_CHECKED, keyFacts, splMultisigFacts, squadsFacts, squadsV3Facts } from './evidence.mjs';
import { splMultisigSummary } from './token.mjs';
import { KEYS, key } from './fixtures/vectors.mjs';

const MS = '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM';
const VAULT = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const squadsSummary = {
  threshold: 5, time_lock_seconds: 86400, members: 10, voters: 10, member_kinds: { single_key: 10, pda: 0, burned: 0 }, config_authority: null,
};
/** readiness.mjs's result shapes, one per class and evidence. */
const RESULTS = {
  none: { address: null, class: 'none' },
  burned: { address: KEYS.burned, class: 'none', burned: true },
  singleKey: { address: KEYS.singleKey, class: 'single_key' },
  splMultisig: { address: key(5), class: 'spl_multisig', multisig: splMultisigSummary({ m: 2, signers: [KEYS.singleKey, '42XHrxUX5skic589HER817BWiJ5xvhJurrFVKjYCPwnb', KEYS.pda, KEYS.burned] }) },
  builtin: { address: null, class: 'builtin' },
  closed: { address: null, class: 'closed' },
  squadsV4: { address: VAULT, class: 'squads_v4', controller: { name: 'Squads v4', program: SQUADS_V4, multisig: MS, vault_index: 0, ...squadsSummary, verified: true, evidence: 'derived', tx: 'sig' } },
  squadsV4Account: { address: VAULT, class: 'squads_v4', controller: { name: 'Squads v4', program: SQUADS_V4, multisig: VAULT, vault_index: null, ...squadsSummary, verified: true, evidence: 'account_owner', tx: null } },
  squadsV3: {
    address: 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz', class: 'squads_v3',
    controller: { name: 'Squads v3', program: SQUADS_V3, multisig: 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ', authority_index: 1, threshold: 4, members: 6, member_kinds: { single_key: 6, pda: 0, burned: 0 }, time_lock_seconds: null, verified: true, evidence: 'derived' },
  },
  governance: {
    address: 'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n', class: 'spl_governance',
    controller: { name: 'SPL Governance', program: 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf', governance: '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF', via: 'native_treasury', fork: true, verified: true, evidence: 'derived' },
  },
  governanceAccount: { address: KEYS.pda, class: 'spl_governance', controller: { name: 'SPL Governance', program: 'GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw', governance: KEYS.pda, via: 'governance_account', fork: false, verified: true, evidence: 'account_owner' } },
  coral: {
    address: '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp', class: 'pda_other',
    controller: { name: 'Coral multisig', program: CORAL_MULTISIG, multisig: 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed', threshold: 6, members: 13, member_kinds: { single_key: 13, pda: 0, burned: 0 }, time_lock_seconds: null, verified: true, evidence: 'derived' },
  },
  stakePool: {
    address: '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS', class: 'pda_other',
    controller: { name: 'Stake pool', program: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy', pool: 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb', role: 'withdraw_authority', verified: true, evidence: 'derived' },
  },
  cpiSigner: { address: KEYS.pda, class: 'pda_other', controller: { program: key(9), evidence: 'cpi_signer', tx: 'sig', signing_uses: 3, verified: false, examined_transactions: 12 } },
  cpiSignerCandidates: { address: KEYS.pda, class: 'pda_other', controller: { program: key(9), evidence: 'cpi_signer', candidates: [key(9), key(10)], picked_by: 'innermost', verified: false } },
  ownerFallback: { address: KEYS.pda, class: 'pda_other', controller: { program: key(9), evidence: 'account_owner', verified: false, examined_transactions: 12 } },
  unknown: { address: KEYS.pda, class: 'pda_unknown', controller: { owner: null, seen_with: [], examined_transactions: 0, signatures_found: 0 } },
  error: { address: null, class: 'error', error: 'getAccountInfo on https://solana-rpc.publicnode.com: HTTP 429' },
  missing: { address: null, class: 'missing' },
};

/** The spec's banned patterns for alert text, applied after removing addresses (base58 can spell anything). */
const BANNED = /risk|risky|safe|unsafe|secure|insecure|danger|critical|weak|strong|vulnerab|exposed|warning|alarm|threat|urgent|broken|compromis|attack|real-time|\bfirst\b|\bonly\b|\bAI\b|artificial intelligence|LLM/i;
const withoutAddresses = (s) => s.replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, '<address>');

describe('evidenceLevel', () => {
  it('keys on controller.verified, never on the evidence string', () => {
    expect(evidenceLevel(RESULTS.squadsV4Account)).toBe('verified'); // evidence 'account_owner', verified
    expect(evidenceLevel(RESULTS.ownerFallback)).toBe('inferred'); // evidence 'account_owner', not verified
    expect(evidenceLevel({ ...RESULTS.ownerFallback, controller: { ...RESULTS.ownerFallback.controller, evidence: 'derived' } })).toBe('inferred');
  });

  it('maps every class', () => {
    const want = {
      none: 'verified', burned: 'verified', singleKey: 'verified', splMultisig: 'verified', builtin: 'verified', closed: 'verified',
      squadsV4: 'verified', squadsV4Account: 'verified', squadsV3: 'verified', governance: 'verified', governanceAccount: 'verified', coral: 'verified', stakePool: 'verified',
      cpiSigner: 'inferred', cpiSignerCandidates: 'inferred', ownerFallback: 'inferred', unknown: 'not_identified', error: 'not_read', missing: 'not_read',
    };
    for (const [name, level] of Object.entries(want)) expect(evidenceLevel(RESULTS[name]), name).toBe(level);
    expect(evidenceLevel(null)).toBe('not_read');
    expect(evidenceLevel(undefined)).toBe('not_read');
    // A Squads class whose controller is not confirmed is not verified.
    expect(evidenceLevel({ class: 'squads_v4', controller: { verified: false } })).toBe('not_identified');
  });

  it('has a text for every level', () => {
    expect(Object.keys(EVIDENCE_TEXT)).toEqual(['verified', 'inferred', 'not_identified', 'not_read']);
    expect(EVIDENCE_TEXT.verified).toBe('verified on-chain');
  });
});

describe('keyFacts', () => {
  it('states the key kind', () => {
    expect(keyFacts('single_key')).toBe('one Ed25519 key (the address is its public key)');
    expect(keyFacts('pda')).toBe('a program-derived address (off the curve; no Ed25519 private key exists for it)');
    expect(keyFacts('burned')).toBe('a small-order address that no key can sign for');
    expect(keyFacts('none')).toBe('no authority');
    expect(keyFacts(null)).toBe('no authority');
  });

  it('states an SPL Token multisig and a Squads v4 vault as the spec words them', () => {
    const twoOfFour = splMultisigSummary({ m: 2, signers: ['42XHrxUX5skic589HER817BWiJ5xvhJurrFVKjYCPwnb', 'BwdZnHHaC7Ho7xAAirLqWVLa9m7iWMkUN7PiZknActzy', 'Cf4s35LcAf9YC7wpdXTSxFg3i3GrvSYMavCVVefw3jd', 'HvhFE75zWkXvL7gAyjvatQcNrPA99ttFEz78kAgPF31v'] });
    expect(keyFacts(twoOfFour)).toBe('SPL Token multisig, 2 of 4 signers; 4 of them Ed25519 keys');
    expect(keyFacts({ type: 'squads_v4_vault', vault_index: 0, multisig: MS, ...squadsSummary })).toBe(
      `Squads v4 vault 0 of ${MS}: 5 of 10 members (10 can vote; 10 are Ed25519 keys), time lock 86400 s, no config authority`,
    );
  });

  it('counts program-derived and small-order members and signers, and says one in the singular', () => {
    expect(splMultisigFacts(RESULTS.splMultisig.multisig)).toBe('SPL Token multisig, 2 of 4 signers; 2 of them Ed25519 keys, 1 a program-derived address, 1 a small-order address');
    expect(splMultisigFacts(splMultisigSummary({ m: 1, signers: [KEYS.singleKey] }))).toBe('SPL Token multisig, 1 of 1 signer; 1 of them an Ed25519 key');
    expect(squadsFacts({ threshold: 1, time_lock_seconds: 0, members: 1, voters: 1, member_kinds: { single_key: 1, pda: 0, burned: 0 }, config_authority: null })).toBe(
      '1 of 1 member (1 can vote; 1 is an Ed25519 key), time lock 0 s, no config authority',
    );
    expect(squadsFacts({ ...squadsSummary, member_kinds: { single_key: 8, pda: 1, burned: 1 }, config_authority: { address: KEYS.singleKey, kind: 'single_key' } })).toBe(
      `5 of 10 members (10 can vote; 8 are Ed25519 keys, 1 is a program-derived address, 1 is a small-order address), time lock 86400 s, config authority ${KEYS.singleKey} (one Ed25519 key (the address is its public key)), which can change members, threshold and time lock without a member vote`,
    );
  });

  it('says so when a caller did not check a key kind, instead of guessing one', () => {
    expect(keyFacts(KIND_NOT_CHECKED)).toBe('key kind not checked in this read; scan this address to see it');
    expect(squadsFacts({ ...squadsSummary, members: 121, voters: 121, member_kinds: { single_key: 39, pda: 0, burned: 0, [KIND_NOT_CHECKED]: 82 }, config_authority: { address: KEYS.singleKey, kind: 'single_key' } })).toMatch(
      /^5 of 121 members \(121 can vote; 39 are Ed25519 keys, 82 not checked\), time lock 86400 s, config authority /,
    );
    const partial = { type: 'spl_token', m: 2, n: 3, signers: [{ address: KEYS.singleKey, kind: 'single_key' }, { address: key(3), kind: KIND_NOT_CHECKED }, { address: key(4), kind: KIND_NOT_CHECKED }] };
    expect(splMultisigFacts(partial)).toBe('SPL Token multisig, 2 of 3 signers; 1 of them an Ed25519 key, 2 not checked');
    expect(BANNED.test(withoutAddresses(keyFacts(KIND_NOT_CHECKED)))).toBe(false);
  });

  it('states a Squads v3 and a Coral multisig with their key kinds and without a time lock', () => {
    expect(squadsV3Facts(RESULTS.squadsV3.controller)).toBe('4 of 6 members (6 are Ed25519 keys); Squads v3 has no time lock');
    expect(squadsV3Facts({ threshold: 1, members: 1, member_kinds: { single_key: 0, pda: 1, burned: 0 } })).toBe('1 of 1 member (0 are Ed25519 keys, 1 is a program-derived address); Squads v3 has no time lock');
    expect(coralFacts(RESULTS.coral.controller)).toBe('6 of 13 owners (13 are Ed25519 keys); Coral has no time lock');
    expect(coralFacts({ threshold: 2, members: 3, member_kinds: { single_key: 1, pda: 0, burned: 0, [KIND_NOT_CHECKED]: 2 } })).toBe('2 of 3 owners (1 is an Ed25519 key, 2 not checked); Coral has no time lock');
    for (const s of [squadsV3Facts(RESULTS.squadsV3.controller), coralFacts(RESULTS.coral.controller)]) expect(s).not.toMatch(BANNED);
  });

  it('refuses a kind it does not know', () => {
    expect(() => keyFacts('exposed')).toThrow(TypeError);
    expect(() => keyFacts({ type: 'other' })).toThrow(TypeError);
  });
});

describe('describeControl', () => {
  it('describes each class in plain facts', () => {
    expect(describeControl(RESULTS.none)).toEqual(['No authority (verified on-chain)']);
    expect(describeControl(RESULTS.burned)).toEqual([`${KEYS.burned}: a small-order address that no key can sign for (verified on-chain)`]);
    expect(describeControl(RESULTS.singleKey)).toEqual([`${KEYS.singleKey}: one Ed25519 key (the address is its public key) (verified on-chain)`]);
    expect(describeControl(RESULTS.squadsV4)).toEqual([
      `${VAULT}: a program-derived address (off the curve; no Ed25519 private key exists for it) (verified on-chain)`,
      `Controller: Squads v4 vault 0 of ${MS} (verified on-chain: derived from ${MS})`,
      `${MS}: 5 of 10 members (10 can vote; 10 are Ed25519 keys), time lock 86400 s, no config authority (verified on-chain)`,
    ]);
    expect(describeControl(RESULTS.squadsV3).slice(1)).toEqual([
      `Controller: Squads v3 authority 1 of ${RESULTS.squadsV3.controller.multisig} (verified on-chain: derived from ${RESULTS.squadsV3.controller.multisig})`,
      `${RESULTS.squadsV3.controller.multisig}: 4 of 6 members (6 are Ed25519 keys); Squads v3 has no time lock (verified on-chain)`,
    ]);
    expect(describeControl(RESULTS.unknown)).toEqual([`${KEYS.pda}: a program-derived address (off the curve; no Ed25519 private key exists for it) (verified on-chain)`, 'Controller: not identified']);
    expect(describeControl(RESULTS.cpiSigner).at(-1)).toBe(`Controller: program ${key(9)}, which signed for it in the transactions read (inferred from history)`);
    expect(describeControl(RESULTS.ownerFallback).at(-1)).toBe(`Controller: program ${key(9)}, which owns its account (inferred from history)`);
    expect(describeControl(RESULTS.error)).toEqual(['Authority: not read']);
    expect(describeControl(RESULTS.missing)).toEqual(['Authority: not read']);
  });

  it('ends every line with its evidence level and uses none of the banned words', () => {
    const ending = /\((verified on-chain(: derived from [1-9A-HJ-NP-Za-km-z]{32,44})?|inferred from history|not identified|not read)\)$/;
    for (const [name, r] of Object.entries(RESULTS)) {
      for (const line of describeControl(r)) {
        expect(ending.test(line) || /: (not identified|not read)$/.test(line), `${name}: ${line}`).toBe(true);
        expect(withoutAddresses(line), `${name}: ${line}`).not.toMatch(BANNED);
      }
    }
    for (const kind of ['single_key', 'pda', 'burned', 'none']) expect(keyFacts(kind)).not.toMatch(BANNED);
  });
});
