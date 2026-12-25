import { t, type Key } from './copy';
import { ATLAS } from './data/atlas';
import { ISSUES } from './data/weekly';
import { longDate } from './lib/format';
import type { Page, Place, Route } from './lib/router';

/** The header links, in order. `more`: the link stands in the header's More menu. */
export const NAV: { page: Page; label: Key; more?: true }[] = [
  { page: 'home', label: 'navScan' },
  { page: 'atlas', label: 'navAtlas' },
  { page: 'keys', label: 'navKeys' },
  { page: 'readiness', label: 'navReadiness' },
  { page: 'qday', label: 'navQday' },
  { page: 'watch', label: 'navWatch' },
  { page: 'weekly', label: 'navWeekly', more: true },
  { page: 'how', label: 'navHow', more: true },
  { page: 'developers', label: 'navDevelopers', more: true },
  { page: 'vault', label: 'navVault', more: true },
  { page: 'bounty', label: 'navBounty', more: true },
  { page: 'roadmap', label: 'navRoadmap', more: true },
];

/** Each page's h1 (focused after client-side navigation) and the word used in its document title. `protocol` stands for one
 *  page per protocol, and its title names it: pageTitle. */
export const PAGE_META: Record<Route, { heading: string; title: Key }> = {
  home: { heading: 'hero-title', title: 'pageTitleHome' },
  atlas: { heading: 'atlas-title', title: 'atlasTitle' },
  keys: { heading: 'keys-title', title: 'keysTitle' },
  protocol: { heading: 'protocol-title', title: 'protocolTitle' },
  readiness: { heading: 'readiness-title', title: 'censusTitle' },
  how: { heading: 'how-title', title: 'navHow' },
  vault: { heading: 'vault-title', title: 'navVault' },
  bounty: { heading: 'bounty-title', title: 'navBounty' },
  qday: { heading: 'qday-title', title: 'pageTitleQday' },
  watch: { heading: 'watch-title', title: 'listTitle' },
  weekly: { heading: 'weekly-title', title: 'weeklyName' },
  roadmap: { heading: 'roadmap-title', title: 'navRoadmap' },
  developers: { heading: 'developers-title', title: 'devTitle' },
  notFound: { heading: 'notfound-title', title: 'notFoundTitle' },
};

/** The document title of a page. */
export function pageTitle({ route, slug }: Place): string {
  if (route === 'home') return t('pageTitleHome');
  const protocol = route === 'protocol' && ATLAS.protocols.find((p) => p.slug === slug);
  const issue = route === 'weekly' && ISSUES.find((i) => i.slug === slug);
  const title = protocol ? t('protocolTitle', { protocol: protocol.name }) : issue ? t('weeklyIssueTitle', { n: issue.number, date: longDate(issue.slug) }) : t(PAGE_META[route].title);
  return `${title} · ${t('pageSuffix')}`;
}
