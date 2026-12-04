import { t } from '../copy';
import { Link, PATHS } from '../lib/router';
import { Section } from './ui';

/** The page for any path that is not a page. */
export function NotFound() {
  return (
    <Section id="notfound" eyebrow={t('notFoundEyebrow')} title={t('notFoundTitle')} sub={t('notFoundSub')}>
      <Link to={PATHS.home} className="inline-flex items-center gap-1 text-sm font-medium text-canary transition-all hover:gap-1.5">
        {t('notFoundLink')} <span aria-hidden>→</span>
      </Link>
    </Section>
  );
}
