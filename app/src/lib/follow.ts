import type { Key } from '../copy';
import type { SolanaReport } from './solana';

/** The titles of the scanned accounts that Qanary Watch follows besides programs (watch/README.md lists the kinds). */
const FOLLOWED: ReadonlySet<Key> = new Set<Key>(['mintTitle', 'squadsV4Title', 'squadsV3Title', 'coralTitle', 'stakePoolTitle']);

/** Whether the bot follows the scanned account: a program that someone can upgrade, a mint, a multisig or a stake pool. */
export function canFollow(report: SolanaReport): boolean {
  if (report.kind === 'program') return typeof report.control === 'object' && report.control !== null;
  return report.kind === 'controlled' && FOLLOWED.has(report.title);
}
