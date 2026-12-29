import { t, type Key } from '../copy';
import { PROGRAMS } from '../data/atlas';
import type { Authority, SolanaReport } from '../lib/solana';
import { typeName } from './atlasFacts';
import { programName } from './atlasMap';
import { CONTROL_LABEL, controllerCounts, QUANTUM_WORD, thresholdOf, verdictOf } from './verdict';

// What a scan report's head, its panels and its share card say about a read, without markup.

/** The kind of thing that was scanned, or the name the Atlas lists a program under. */
export function reportTitle(report: SolanaReport): string {
  if (report.kind === 'program') {
    const listed = PROGRAMS.get(report.address);
    return listed ? programName(listed) : t('programTitle');
  }
  return t(report.kind === 'wallet' ? 'walletTitle' : report.kind === 'account' ? 'accountTitle' : report.title);
}

/** The authority whose controller the panels may name: a controlled card's basis row, a program's upgrade authority, or a
 *  program-derived wallet itself. None for a program-owned account: its owner program's upgrade authority can change that
 *  program, but the program's code decides who controls the account. */
export function axisAuthority(report: SolanaReport, basisRow: number | null): Authority | undefined {
  if (report.kind === 'controlled') return basisRow !== null ? report.rows[basisRow]?.authority : undefined;
  if (report.kind === 'wallet') return report.controller && { address: report.address, kind: 'pda', controller: report.controller };
  if (report.kind !== 'program' || report.control === 'closed' || report.control === 'builtin') return undefined;
  return report.control;
}

/** What is known about a controller beyond its threshold. `voters` is null where every member has a vote. */
export type ControllerFacts = { name: string; voters: number | null; members: number };

/** A multisig's kind and how many members it has; null for any other authority. */
export function controllerFacts(a: Authority | undefined): ControllerFacts | null {
  const c = thresholdOf(a?.controller);
  // Only Squads v4 has members without a vote.
  return c && { name: typeName({ kind: c.type }), voters: c.type === 'squads_v4' ? controllerCounts(c).n : null, members: c.members.length };
}

/** The facts on a program's share card: who can upgrade it, how many must approve and which signatures suffice. The
 *  approvals are left out where the read gives no number, and say so when one key can change them without a vote. */
export function cardFacts(report: SolanaReport): [Key, string][] {
  const v = verdictOf(report);
  const controller = controllerFacts(axisAuthority(report, v.basisRow));
  const approvals = v.counts ? t(v.quantum === 'config_key' ? 'cardConfigKey' : 'censusOf', { n: v.counts.m, total: v.counts.n }) : v.quantum === 'key' || v.quantum === 'pq_key' ? t('cardOneKey') : null;
  return [
    ['cardControl', controller?.name ?? t(CONTROL_LABEL[v.control], v.counts)],
    ...(approvals ? [['cardApprovals', approvals] as [Key, string]] : []),
    ['cardSignatures', t(QUANTUM_WORD[v.quantum])],
  ];
}
