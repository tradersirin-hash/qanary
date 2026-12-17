import type { ReactNode } from 'react';
import { t, type Key } from '../copy';
import { utcMinute } from '../lib/format';
import { AddressChip, Badge, type Tone } from './ui';

/** The id of a report's h1. App moves the focus there when a scan is done. */
export const REPORT_TITLE = 'report-title';

/** The top of a scan report: what was read, its address, when, the verdict in words and what can be done with it. */
export function ReportHead({
  eyebrow,
  title,
  address,
  href,
  at,
  tone,
  verdict,
  vars,
  actions,
}: {
  eyebrow: Key;
  title: string;
  address: string;
  href: string;
  /** When the read finished, in ms since 1970. */
  at?: number;
  tone: Tone;
  verdict: Key;
  /** Fills the verdict's slots, such as {m} and {n} in a multisig label. */
  vars?: Record<string, string | number>;
  actions?: ReactNode;
}) {
  const time = at === undefined ? null : utcMinute(at);
  return (
    <div className="q-intro">
      <div>
        <p className="q-eyebrow">{t(eyebrow)}</p>
        <h1 id={REPORT_TITLE} tabIndex={-1} className="q-title focus:outline-hidden">
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-sm text-fg-muted">
          <AddressChip value={address} href={href} />
          {time && <span>{t('repReadAt', { time })}</span>}
          <Badge tone={tone} label={verdict} vars={vars} />
        </div>
      </div>
      {actions && <div className="q-actions">{actions}</div>}
    </div>
  );
}

/** A threshold as marks: as many lit as must approve, out of those who can. The text beside it says the same. */
export function Quorum({ m, n }: { m: number; n: number }) {
  return (
    <span aria-hidden className="q-quorum">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} data-lit={i < m ? '' : undefined} />
      ))}
    </span>
  );
}
