import type { ReactNode } from 'react';
import { t } from '../copy';
import { GROUPS, PROGRAMS, protocolsOn, type Protocol } from '../data/atlas';
import type { AuthorityChange, MultisigChange, Redeploy, Side } from '../data/history';
import { longDate } from '../lib/format';
import { solscan } from '../lib/links';
import { Link, PATHS, protocolPath } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { changeLines, programBehind, runnerOf, typeName } from './atlasFacts';
import { programName, shortName } from './atlasMap';
import { AddressChip, rich } from './ui';

// The changes of one period as rows, for a protocol page and for an issue of Qanary Weekly. Facts only: no change gets a
// warning color.

/** A program's name, which opens the scanner on it. */
export function ProgramLink({ id }: { id: string }) {
  return (
    <Link to={`${PATHS.home}${addressHash(id)}`} className="q-record-name">
      <span className="sr-only">{t('atlasOpenScan')}: </span>
      {programName(PROGRAMS.get(id)!)} <span aria-hidden>↗</span>
    </Link>
  );
}

/** Names of protocols, each a link to its page. */
export function ProtocolLinks({ protocols }: { protocols: readonly Protocol[] }) {
  return protocols.map((p, i) => (
    <span key={p.slug}>
      {i > 0 && ', '}
      <Link to={protocolPath(p.slug)} className="underline decoration-line-strong underline-offset-4 hover:text-canary">
        {shortName(p)}
      </Link>
    </span>
  ));
}

function Row({ id, token, children }: { id: string; token: string; children?: ReactNode }) {
  return (
    <li className="q-record q-change">
      <div>
        <ProgramLink id={id} />
        {children}
      </div>
      <span className="q-token">{token}</span>
    </li>
  );
}

/** The program a multisig goes by, of those it could upgrade at the time. */
export const programOf = (c: MultisigChange): string => {
  const group = GROUPS.get(c.multisig);
  return group ? programBehind(group).id : c.programs[0];
};

const sideOf = ({ kind, address, threshold, voters, inferred }: Side) => (
  <>
    {typeName({ kind })} {address && <AddressChip value={address} href={solscan(address)} />}
    {threshold !== null && voters !== null && `, ${t('atlasApprove', { m: threshold, n: voters })}`}
    {inferred && ` (${t('atlasInferred')})`}
  </>
);

/** Each program once, with what changed on it. `others`: names the other listed protocols that rely on the program. */
export function ChangeRows({ redeployed = [], authorities = [], multisigs = [], others = false }: { redeployed?: readonly Redeploy[]; authorities?: readonly AuthorityChange[]; multisigs?: readonly MultisigChange[]; others?: boolean }) {
  const reach = (id: string) => {
    const runner = runnerOf(id);
    const rest = protocolsOn(id).filter((p) => p !== runner);
    return others && rest.length > 0 && <small>{rich(runner ? 'recordAlso' : 'recordUsedBy', { protocols: <ProtocolLinks protocols={rest} /> })}</small>;
  };
  return (
    <ul>
      {authorities.map((c) => (
        <Row key={`a-${c.program}`} id={c.program} token={t('histDidAuthority')}>
          <small>{rich('recordAuthority', { before: sideOf(c.before), now: sideOf(c.now) })}</small>
          {reach(c.program)}
        </Row>
      ))}
      {multisigs.map((c) => (
        <Row key={`m-${c.multisig}`} id={programOf(c)} token={t(c.signers_changed ? 'recordSigners' : 'histDidSettings')}>
          <small>
            {t(c.programs.length === 1 ? 'recordMultisigOne' : 'recordMultisig', { n: c.programs.length })} <AddressChip value={c.multisig} href={solscan(c.multisig)} />{' '}
            {changeLines({ group: { ...c.now, signers_changed: c.signers_changed, signers_added: c.added, signers_removed: c.removed }, before: c.before }).join(' ')}
          </small>
          {reach(programOf(c))}
        </Row>
      ))}
      {redeployed.map((c) => (
        <Row key={`r-${c.program}`} id={c.program} token={c.date ? longDate(c.date) : t('histRedeployed')}>
          <small>{t('histDidRedeploy')}</small>
          {reach(c.program)}
        </Row>
      ))}
    </ul>
  );
}
