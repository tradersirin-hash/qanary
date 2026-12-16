import type { Key } from './copy';
import type { Page, Route } from './lib/router';

/** The header links, in order. */
export const NAV: { page: Page; label: Key }[] = [
  { page: 'home', label: 'navScan' },
  { page: 'atlas', label: 'navAtlas' },
  { page: 'readiness', label: 'navReadiness' },
  { page: 'qday', label: 'navQday' },
  { page: 'how', label: 'navHow' },
  { page: 'vault', label: 'navVault' },
  { page: 'bounty', label: 'navBounty' },
  { page: 'roadmap', label: 'navRoadmap' },
];

/** Each page's h1 (focused after client-side navigation) and the word used in its document title. */
export const PAGE_META: Record<Route, { heading: string; title: Key }> = {
  home: { heading: 'hero-title', title: 'pageTitleHome' },
  atlas: { heading: 'atlas-title', title: 'atlasTitle' },
  readiness: { heading: 'readiness-title', title: 'censusTitle' },
  how:{ heading: 'how-title', title: 'navHow' },
  vault: { heading: 'vault-title', title: 'navVault' },
  bounty: { heading: 'bounty-title', title: 'navBounty' },
  qday: { heading: 'qday-title', title: 'pageTitleQday' },
  roadmap: { heading: 'roadmap-title', title: 'navRoadmap' },
  notFound: { heading: 'notfound-title', title: 'notFoundTitle' },
};
