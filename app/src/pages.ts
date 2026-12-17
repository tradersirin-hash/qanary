import type { Key } from './copy';
import type { Page, Route } from './lib/router';

/** The header links, in order. `more`: the link stands in the header's More menu. */
export const NAV: { page: Page; label: Key; more?: true }[] = [
  { page: 'home', label: 'navScan' },
  { page: 'atlas', label: 'navAtlas' },
  { page: 'readiness', label: 'navReadiness' },
  { page: 'qday', label: 'navQday' },
  { page: 'watch', label: 'navWatch' },
  { page: 'how', label: 'navHow', more: true },
  { page: 'vault', label: 'navVault', more: true },
  { page: 'bounty', label: 'navBounty', more: true },
  { page: 'roadmap', label: 'navRoadmap', more: true },
];

/** Each page's h1 (focused after client-side navigation) and the word used in its document title. */
export const PAGE_META: Record<Route, { heading: string; title: Key }> = {
  home: { heading: 'hero-title', title: 'pageTitleHome' },
  atlas: { heading: 'atlas-title', title: 'atlasTitle' },
  readiness: { heading: 'readiness-title', title: 'censusTitle' },
  how: { heading: 'how-title', title: 'navHow' },
  vault: { heading: 'vault-title', title: 'navVault' },
  bounty: { heading: 'bounty-title', title: 'navBounty' },
  qday: { heading: 'qday-title', title: 'pageTitleQday' },
  watch: { heading: 'watch-title', title: 'listTitle' },
  roadmap: { heading: 'roadmap-title', title: 'navRoadmap' },
  notFound: { heading: 'notfound-title', title: 'notFoundTitle' },
};
