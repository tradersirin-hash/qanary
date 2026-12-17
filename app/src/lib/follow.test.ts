import { describe, expect, it } from 'vitest';
import { canFollow } from './follow';
import type { SolanaReport } from './solana';

const report = (r: object) => ({ address: '11111111111111111111111111111111', ...r }) as unknown as SolanaReport;

describe('canFollow', () => {
  it('takes a program that someone can upgrade, and none that no key can change', () => {
    expect(canFollow(report({ kind: 'program', control: { address: 'x', kind: 'exposed' } }))).toBe(true);
    for (const control of [null, undefined, 'closed', 'builtin']) expect(canFollow(report({ kind: 'program', control })), String(control)).toBe(false);
  });

  it('takes mints, multisigs and stake pools, and no account the bot refuses', () => {
    for (const title of ['mintTitle', 'squadsV4Title', 'squadsV3Title', 'coralTitle', 'stakePoolTitle']) expect(canFollow(report({ kind: 'controlled', title })), title).toBe(true);
    for (const title of ['tokenAccountTitle', 'multisigTitle', 'governanceTitle', 'nonceTitle', 'programDataTitle', 'bufferTitle', 'stakeTitle']) expect(canFollow(report({ kind: 'controlled', title })), title).toBe(false);
    expect(canFollow(report({ kind: 'wallet', key: 'exposed' }))).toBe(false);
  });
});
