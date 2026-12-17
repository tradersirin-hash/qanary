import type { ControlKind, Counts, Protocol } from './atlas';
import raw from './history.json';

// What changed between the Atlas reads, one period per pair of reads, newest first. scripts/history.mjs writes it from
// atlas.json and says what a period can and cannot show. The protocol pages and Qanary Weekly read it.

/** Who controlled a program at one read. `address`: the multisig, the program or the key to open for it. */
export type Side = { kind: ControlKind; address: string | null; threshold: number | null; voters: number | null; inferred: boolean };
export type Redeploy = { program: string; date: string | null; slot: number | null };
export type AuthorityChange = { program: string; before: Side; now: Side };
/** New signers, or new settings. `added` and `removed` are null when they are not known. */
export type MultisigChange = {
  multisig: string;
  type: ControlKind;
  /** The listed programs it can upgrade. */
  programs: string[];
  signers_changed: boolean | null;
  added: number | null;
  removed: number | null;
  before: Counts;
  now: Counts;
};

export type Period = {
  from: string;
  from_slot: number;
  to: string;
  to_slot: number;
  protocols: number;
  programs: number;
  /** Programs that both reads have. The others are new in this read, with nothing to compare. */
  programs_compared: number;
  multisigs_compared: number;
  signers_not_determined: number;
  redeployed: Redeploy[];
  authorities: AuthorityChange[];
  multisigs: MultisigChange[];
};

export const HISTORY = raw.periods as Period[];

export type ProtocolPeriod = Pick<Period, 'from' | 'to' | 'redeployed' | 'authorities' | 'multisigs'>;

/** Each period with only the changes on the programs a protocol runs or uses. */
export function historyOf(protocol: Pick<Protocol, 'programs'>, periods: readonly Period[] = HISTORY): ProtocolPeriod[] {
  const ids = new Set(protocol.programs.map((p) => p.id));
  return periods.map(({ from, to, redeployed, authorities, multisigs }) => ({
    from,
    to,
    redeployed: redeployed.filter((x) => ids.has(x.program)),
    authorities: authorities.filter((x) => ids.has(x.program)),
    multisigs: multisigs.filter((x) => x.programs.some((id) => ids.has(id))),
  }));
}
