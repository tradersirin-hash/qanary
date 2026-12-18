import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { retiredProtocol } from '../data/listed';
import { longDate } from '../lib/format';
import { Link, PATHS, usePathname } from '../lib/router';
import { Section } from './ui';

/** The protocol of /protocol/<slug> when the Atlas listed it before and lists it no longer. */
function retiredOf(pathname: string) {
  const [, slug] = /^\/protocol\/([a-z0-9-]+)\/?$/.exec(pathname.toLowerCase()) ?? [];
  return slug ? retiredProtocol(slug, ATLAS.protocols) : null;
}

/** The page for any path that is not a page. The old page of a protocol that left the Atlas says so, for the links a
 *  badge or another site still carries. */
export function NotFound({ pathname }: { pathname?: string } = {}) {
  const shown = usePathname();
  const retired = retiredOf(pathname ?? shown);
  if (retired) {
    const vars = { protocol: retired.name, date: longDate(ATLAS.read_at) };
    return (
      <Section id="notfound" eyebrow={t('devRetiredEyebrow')} title={t('devRetiredTitle', vars)} sub={t('devRetiredSub', vars)}>
        <Link to={PATHS.atlas} className="inline-flex items-center gap-1 text-sm font-medium text-canary transition-all hover:gap-1.5">
          {t('devRetiredLink')} <span aria-hidden>→</span>
        </Link>
      </Section>
    );
  }
  return (
    <Section id="notfound" eyebrow={t('notFoundEyebrow')} title={t('notFoundTitle')} sub={t('notFoundSub')}>
      <Link to={PATHS.home} className="inline-flex items-center gap-1 text-sm font-medium text-canary transition-all hover:gap-1.5">
        {t('notFoundLink')} <span aria-hidden>→</span>
      </Link>
    </Section>
  );
}
