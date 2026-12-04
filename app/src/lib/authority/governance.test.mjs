import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as constants from './constants.mjs';
import { GOVERNANCE_ACCOUNT_TYPES, LOADER_UPGRADEABLE, SQUADS_V4 } from './constants.mjs';
import { decodeGovernance, GOVERNANCE_PROGRAMS, governanceLoggers, nativeTreasuryPda, SPL_GOVERNANCE } from './governance.mjs';
import { addressBytes, findProgramAddress, keyKind } from './keys.mjs';
import { governanceBytes, key, prng, randomBytes } from './fixtures/vectors.mjs';

/** The governance fork whose native treasury holds SPL Governance's upgrade authority in readiness.mjs's self-test. */
const FORK = 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf';
const OUTER = key(9);

/** readiness.mjs's GOVERNANCE_PROGRAMS, read from its source (it runs the census on import, so it is not imported). */
function readinessGovernancePrograms() {
  const source = readFileSync(new URL('../../../scripts/readiness.mjs', import.meta.url), 'utf8');
  const block = /^const GOVERNANCE_PROGRAMS = new Set\(\[([\s\S]*?)\]\);$/m.exec(source);
  if (!block) throw new Error('GOVERNANCE_PROGRAMS not found in readiness.mjs');
  return [...block[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

/** Log lines of one instruction of `program` at `depth`, around `body`. */
const run = (program, depth, body = [], end = 'success') => [
  `Program ${program} invoke [${depth}]`,
  ...body,
  `Program ${program} consumed 4210 of 200000 compute units`,
  end === 'success' ? `Program ${program} success` : `Program ${program} failed: custom program error: 0x1`,
];
const marker = 'Program log: GOVERNANCE-INSTRUCTION: ExecuteTransaction';

describe('GOVERNANCE_PROGRAMS', () => {
  it('is the table of constants.mjs and the same list as readiness.mjs\'s, in the same order', () => {
    expect(GOVERNANCE_PROGRAMS).toBe(constants.GOVERNANCE_PROGRAMS);
    expect(SPL_GOVERNANCE).toBe(constants.SPL_GOVERNANCE);
    const readiness = readinessGovernancePrograms();
    expect(readiness).toHaveLength(34);
    expect([...GOVERNANCE_PROGRAMS]).toEqual(readiness);
    expect(GOVERNANCE_PROGRAMS.has(SPL_GOVERNANCE)).toBe(true);
    expect(GOVERNANCE_PROGRAMS.has(FORK)).toBe(false); // found by its logs in the self-test
    expect(() => GOVERNANCE_PROGRAMS.add(FORK)).toThrow(TypeError);
  });
});

describe('governanceLoggers', () => {
  it('names the program that printed the line, past the CPIs it makes', () => {
    const logs = [
      ...run('ComputeBudget111111111111111111111111111111', 1),
      ...run(FORK, 1, [marker, ...run(LOADER_UPGRADEABLE, 2, ['Program log: Upgraded program'])]),
    ];
    expect(governanceLoggers(logs)).toEqual(new Set([FORK]));
  });

  it('names a program called through CPI, and the caller only for a line printed after the call returned', () => {
    const inner = run(FORK, 2, [marker]);
    expect(governanceLoggers(run(OUTER, 1, ['Program log: Instruction: Execute', ...inner]))).toEqual(new Set([FORK]));
    expect(governanceLoggers(run(OUTER, 1, [...inner, marker]))).toEqual(new Set([FORK, OUTER]));
    // A failed inner instruction returns too.
    expect(governanceLoggers(run(OUTER, 1, [...run(key(10), 2, [], 'failed'), marker]))).toEqual(new Set([OUTER]));
  });

  it('skips a line printed outside any instruction and lines that are not program logs', () => {
    expect(governanceLoggers([marker, ...run(OUTER, 1), marker, 'Log truncated'])).toEqual(new Set());
    expect(governanceLoggers(run(OUTER, 1, ['Program log: governance-instruction: lower case', `Program data: ${marker}`]))).toEqual(new Set());
  });

  it('adds the given ids, and returns a new Set', () => {
    const logs = run(FORK, 1, [marker]);
    const all = governanceLoggers(logs, GOVERNANCE_PROGRAMS);
    expect(all.size).toBe(GOVERNANCE_PROGRAMS.size + 1);
    expect(all.has(FORK) && all.has(SPL_GOVERNANCE)).toBe(true);
    const known = governanceLoggers(undefined, GOVERNANCE_PROGRAMS);
    expect(known).toEqual(new Set(GOVERNANCE_PROGRAMS));
    known.add(OUTER);
    expect(GOVERNANCE_PROGRAMS.has(OUTER)).toBe(false);
    expect(governanceLoggers(logs, [OUTER])).toEqual(new Set([OUTER, FORK]));
  });

  it('returns an empty Set for logs that are missing or malformed, and never throws', () => {
    for (const logs of [undefined, null, '', marker, {}, 42, [null, 7, {}, ['x']], [`Program ${FORK} invoke [1]`, null, marker]]) {
      expect(() => governanceLoggers(logs)).not.toThrow();
    }
    expect(governanceLoggers(null)).toEqual(new Set());
    expect(governanceLoggers({ length: 1, 0: marker })).toEqual(new Set());
    expect(governanceLoggers([`Program ${FORK} invoke [1]`, null, marker])).toEqual(new Set([FORK]));
  });
});

describe('decodeGovernance', () => {
  const REALM = key(11);
  const GOVERNED = key(12);

  it('reads the realm and governed account of a governance account under a listed program', () => {
    expect(decodeGovernance({ owner: SPL_GOVERNANCE, bytes: governanceBytes({ realm: REALM, governed: GOVERNED }) })).toEqual({
      program: SPL_GOVERNANCE, accountType: 18, realm: REALM, governedAccount: GOVERNED,
    });
  });

  it('accepts the V1 and V2 governance types and refuses every other account type', () => {
    expect([...GOVERNANCE_ACCOUNT_TYPES]).toEqual([3, 4, 9, 10, 18, 19, 20, 21]);
    expect(() => GOVERNANCE_ACCOUNT_TYPES.add(17)).toThrow(TypeError);
    for (let type = 0; type < 256; type++) {
      const decoded = decodeGovernance({ owner: SPL_GOVERNANCE, bytes: governanceBytes({ type, realm: REALM, governed: GOVERNED }) });
      if (GOVERNANCE_ACCOUNT_TYPES.has(type)) expect(decoded).toEqual({ program: SPL_GOVERNANCE, accountType: type, realm: REALM, governedAccount: GOVERNED });
      else expect(decoded, `type ${type}`).toBeNull();
    }
  });

  it('checks the owner against the list it is given, which defaults to the Realms programs', () => {
    const bytes = governanceBytes();
    expect(decodeGovernance({ owner: FORK, bytes })).toBeNull();
    expect(decodeGovernance({ owner: FORK, bytes }, new Set([FORK]))).toMatchObject({ program: FORK, accountType: 18 });
    expect(decodeGovernance({ owner: SPL_GOVERNANCE, bytes }, new Set([FORK]))).toBeNull();
    expect(decodeGovernance({ owner: SQUADS_V4, bytes })).toBeNull();
    for (const id of GOVERNANCE_PROGRAMS) expect(decodeGovernance({ owner: id, bytes })?.program).toBe(id);
  });

  it('needs 65 bytes and an account, and never throws', () => {
    expect(decodeGovernance({ owner: SPL_GOVERNANCE, bytes: governanceBytes({ length: 64 }) })).toBeNull();
    expect(decodeGovernance({ owner: SPL_GOVERNANCE, bytes: governanceBytes({ length: 65 }) })).toMatchObject({ realm: key(1), governedAccount: key(2) });
    for (const account of [undefined, null, {}, 'x', { owner: SPL_GOVERNANCE }, { owner: SPL_GOVERNANCE, bytes: [...governanceBytes()] }, { owner: 7, bytes: governanceBytes() }]) {
      expect(decodeGovernance(account)).toBeNull();
    }
    expect(decodeGovernance({ owner: SPL_GOVERNANCE, bytes: governanceBytes() }, null)).toBeNull();
    const next = prng(7);
    for (let i = 0; i < 200; i++) {
      const bytes = randomBytes(next, next() % 300);
      expect(() => decodeGovernance({ owner: SPL_GOVERNANCE, bytes })).not.toThrow();
    }
  });
});

describe('nativeTreasuryPda', () => {
  it('derives ["native-treasury", governance] under the governance program it is given', async () => {
    const governance = '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF';
    const treasury = await nativeTreasuryPda(FORK, governance);
    expect(treasury).toBe((await findProgramAddress(['native-treasury', addressBytes(governance)], FORK))[0]);
    const underSpl = await nativeTreasuryPda(SPL_GOVERNANCE, governance);
    expect(underSpl).not.toBe(treasury);
    expect([keyKind(treasury), keyKind(underSpl)]).toEqual(['pda', 'pda']);
  });

  it('rejects an argument that is not an address', async () => {
    await expect(nativeTreasuryPda(FORK, 'not an address')).rejects.toThrow(TypeError);
    await expect(nativeTreasuryPda('not an address', OUTER)).rejects.toThrow(TypeError);
  });
});
