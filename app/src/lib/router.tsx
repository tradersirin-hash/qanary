import { useState, useSyncExternalStore, type ComponentProps } from 'react';
import atlas from '../data/atlas.json';
import weekly from '../data/weekly.json';
import { addressHash, hasAddress } from './scanLink';

/** Every page has its own path. app/vercel.json rewrites every path outside /assets/ and /api/ to index.html, so a new page loads directly with no change there (router.test.ts checks it). A page with a link card of its own is served from its own file instead (src/pageCards.ts). */
export const PATHS = {
  home: '/',
  atlas: '/atlas',
  keys: '/keys',
  readiness: '/readiness',
  how: '/how',
  vault: '/vault',
  bounty: '/bounty',
  qday: '/qday',
  watch: '/watch',
  weekly: '/weekly',
  roadmap: '/roadmap',
  developers: '/developers',
} as const;
export type Page = keyof typeof PATHS;
export type Route = Page | 'protocol' | 'notFound';

/** A route and, for a page that stands for many, which one: a protocol of the Atlas, or an issue of Qanary Weekly. The
 *  slug is null on every other page, and on /weekly, which shows the newest issue. */
export type Place = { route: Route; slug: string | null };

const SLUGS: Readonly<Record<'protocol' | 'weekly', ReadonlySet<string>>> = {
  protocol: new Set(atlas.protocols.map((p) => p.slug)),
  weekly: new Set(weekly.issues.map((i) => i.slug)),
};

export const protocolPath = (slug: string): string => `/protocol/${slug}`;
export const issuePath = (slug: string): string => `${PATHS.weekly}/${slug}`;

export function parsePlace(pathname: string): Place {
  // /atlas.html: the file a page with its own link card is built to.
  const path = pathname.toLowerCase().replace(/\/index\.html$/, '/').replace(/(\w)\.html$/, '$1').replace(/\/+$/, '') || '/';
  for (const [page, p] of Object.entries(PATHS)) if (p === path) return { route: page as Page, slug: null };
  const [, route, slug] = /^\/(protocol|weekly)\/([a-z0-9-]+)$/.exec(path) ?? [];
  if ((route === 'protocol' || route === 'weekly') && SLUGS[route].has(slug)) return { route, slug };
  return { route: 'notFound', slug: null };
}

export const parseRoute = (pathname: string): Route => parsePlace(pathname).route;

/** The one path of a place; null for the not-found page, which has none. */
export function pathOf({ route, slug }: Place): string | null {
  if (route === 'notFound') return null;
  if (route === 'protocol') return protocolPath(slug!);
  return route === 'weekly' && slug ? issuePath(slug) : PATHS[route];
}

// Links from the old one-page site pointed at sections: /#vault and so on.
const LEGACY_HASH: Record<string, Page> = { '#scan': 'home', '#how': 'how', '#vault': 'vault', '#bounty': 'bounty', '#qday': 'qday' };

/** The URL a page load settles on: old section links, /index.html, /atlas.html, trailing slashes and odd casing become the page's
 *  own path; an older scan link's ?a= moves into the fragment (#a=), and other pages drop the scanned address. */
export function normalizedUrl(pathname: string, search: string, hash: string): string {
  let place = parsePlace(pathname);
  let nextHash = hash;
  if (place.route === 'home' && LEGACY_HASH[hash]) {
    place = { route: LEGACY_HASH[hash], slug: null };
    nextHash = '';
  }
  const params = new URLSearchParams(search);
  const legacy = params.get('a');
  params.delete('a');
  if (place.route !== 'home') {
    if (hasAddress(nextHash)) nextHash = '';
  } else if (legacy && !hasAddress(nextHash)) {
    nextHash = addressHash(legacy);
  }
  const query = params.toString();
  return (pathOf(place) ?? pathname) + (query ? `?${query}` : '') + nextHash;
}

/** Runs once before the first render, so the address bar shows the normalized URL. */
export function normalizeInitialUrl() {
  const { pathname, search, hash } = window.location;
  const next = normalizedUrl(pathname, search, hash);
  if (next !== pathname + search + hash) window.history.replaceState(null, '', next);
}

const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('popstate', onChange);
  };
}

const currentPath = () => window.location.pathname;

/** The path of the page shown; '/' when rendered outside a browser. */
export const usePathname = (): string => useSyncExternalStore(subscribe, currentPath, () => '/');

export const useLocation = (): Place => parsePlace(usePathname());

/** Which protocol or issue a page shows. A page stays mounted while another one is open, and keeps its slug then. */
export function useSlug(route: 'protocol' | 'weekly'): string | null {
  const place = useLocation();
  const [slug, setSlug] = useState(place.route === route ? place.slug : null);
  if (place.route === route && place.slug !== slug) setSlug(place.slug);
  return place.route === route ? place.slug : slug;
}

function subscribeHash(onChange: () => void) {
  const stop = subscribe(onChange);
  window.addEventListener('hashchange', onChange);
  return () => {
    stop();
    window.removeEventListener('hashchange', onChange);
  };
}

/** The URL's fragment, for a page that keeps a place in it (the Atlas map). */
export const useHash = (): string => useSyncExternalStore(subscribeHash, () => window.location.hash, () => '');

/** The id of the page section a fragment names (#how-we-know); null for none and for a scan link's #a=. */
export function sectionId(hash: string): string | null {
  const id = hash.replace(/^#/, '');
  return /^[a-z][a-z0-9-]*$/.test(id) && !hasAddress(hash) ? id : null;
}

/** Scrolls to the section `hash` names and focuses its heading (the element its aria-labelledby names, else the section
 *  itself). False, doing nothing, when the fragment names no element on the page or one that is hidden, such as an entry
 *  a filter leaves out: it can be neither scrolled to nor focused. */
export function showSection(hash: string): boolean {
  const id = sectionId(hash);
  const section = id ? document.getElementById(id) : null;
  if (!section || section.closest('[hidden]')) return false;
  // An entry that folds (<details>) opens before the page scrolls to it.
  if (section.tagName === 'DETAILS') (section as HTMLDetailsElement).open = true;
  section.scrollIntoView({ block: 'start', behavior: 'instant' });
  const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
  (heading ?? section).focus({ preventScroll: true });
  return true;
}

/** Opens `to`, a page path with an optional section fragment (/how#how-we-know). App's layout effect then opens the
 *  new page at its top, or at the section the fragment names. */
export function navigate(to: string) {
  const [path, fragment = ''] = to.split('#', 2);
  const hash = fragment ? `#${fragment}` : '';
  // The link to the page already shown: no new history entry, just back to its top, or to the section it names.
  if (pathOf(parsePlace(path)) === pathOf(parsePlace(window.location.pathname))) {
    if (hash) window.history.replaceState(null, '', path + window.location.search + hash);
    else if (path !== window.location.pathname) window.history.replaceState(null, '', path + window.location.search + window.location.hash);
    if (!showSection(hash)) window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }
  window.history.pushState(null, '', to);
  for (const l of listeners) l();
}

/** A page link: a real href for new tabs and crawlers, client-side navigation for plain left clicks. */
export function Link({ to, onClick, ...rest }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (rest.target && rest.target !== '_self') return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    />
  );
}
