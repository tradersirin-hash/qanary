import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Atlas } from './components/Atlas';
import { EvmResult } from './components/EvmResult';
import { HeroRadar } from './components/HeroRadar';
import { HowItWorks } from './components/HowItWorks';
import { AlertTriangle, Copy, Lock, Radar } from './components/icons';
import { NotFound } from './components/NotFound';
import { QdayPage } from './components/PqStatus';
import { Readiness } from './components/Readiness';
import { Roadmap } from './components/Roadmap';
import { SiteFooter } from './components/SiteFooter';
import { SolanaResult } from './components/SolanaResult';
import { StatsStrip } from './components/StatsStrip';
import { Button, Card, cn, LiveTag, Section, Skeleton } from './components/ui';
import { WalletBar } from './components/WalletBar';
import { DEPLOYMENT, t, tOn, type Key } from './copy';
import { CANARY_CLUSTER, VAULT_CLUSTER } from './lib/constants';
import { detectAddress } from './lib/detect';
import type { EvmReport } from './lib/evm';
import { SITE_URL } from './lib/links';
import { Link, parseRoute, PATHS, showSection, useRoute, type Route } from './lib/router';
import { countScan } from './lib/scanCount';
import { addressFromUrl, addressOnHashChange, onScannerOpen, urlWithAddress } from './lib/scanLink';
import type { ScanStage, SolanaReport } from './lib/solana';
import { knownCanary, useCanary } from './lib/useCanary';
import { useWallet } from './lib/useWallet';
import { NAV, PAGE_META } from './pages';

// The Vault and Bounty panels pull in @solana/kit, bip39 and LM-OTS; they load as their own chunks.
const VaultPanel = lazy(() => import('./components/VaultPanel').then((m) => ({ default: m.VaultPanel })));
const CanaryPanel = lazy(() => import('./components/CanaryPanel').then((m) => ({ default: m.CanaryPanel })));
const PanelFallback = () => <div className="h-72 rounded-card border border-line bg-panel motion-safe:animate-pulse" />;

type Result = { chain: 'solana'; report: SolanaReport } | { chain: 'evm'; report: EvmReport };

// Neutral examples, one of each kind: a program upgraded through a program-derived address, the wrapped SOL mint
// (no mint or freeze authority) and the Associated Token Account program, owned by BPFLoader2, an older loader with
// no upgrade instruction. (The SPL Token program moved to the upgradeable loader through a feature gate.)
const EXAMPLES: { label: Key; value: string; chain: 'SOL' | 'EVM' }[] = [
  { label: 'exJupiter', value: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', chain: 'SOL' },
  { label: 'exWsolMint', value: 'So11111111111111111111111111111111111111112', chain: 'SOL' },
  { label: 'exAtaProgram', value: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', chain: 'SOL' },
];

/** The scanned address in the page's URL (#a=, or an older link's ?a=). */
function readQuery(): string {
  return addressFromUrl(window.location.search, window.location.hash);
}

/** Puts `value` into the URL's fragment (#a=), which the browser never sends to a server; '' removes it. */
function writeQuery(value: string) {
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', urlWithAddress(pathname, search, value));
}

/** Sets (creating if needed) a <link> or <meta> in <head>. index.html carries none of these per-page tags; the file of a page
 *  with its own link card (pageCards.ts) has its canonical link and og:url, which are then updated in place. */
function setHeadTag(selector: string, create: () => HTMLElement, attr: string, value: string | null) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (value === null) {
    el?.remove();
    return;
  }
  if (!el) document.head.append((el = create()));
  el.setAttribute(attr, value);
}

function newHeadEl(tag: 'link' | 'meta', key: string, value: string) {
  const el = document.createElement(tag);
  el.setAttribute(key, value);
  return el;
}

const SAME_CLUSTER = CANARY_CLUSTER === VAULT_CLUSTER;
// The vault program checks the canary on its own cluster, so the vault page reads that one. On one cluster it is
// the same canary the home and bounty pages show.
const CANARY_PAGES: ReadonlySet<Route> = new Set(SAME_CLUSTER ? ['home', 'vault', 'bounty'] : ['home', 'bounty']);

/** The placeholder while a scan runs. Its caption says when the scan has moved on to the controller lookup. */
function ResultSkeleton({ stage }: { stage: ScanStage | null }) {
  return (
    <Card>
      <div className="flex items-center gap-3">
        <Skeleton className="h-10 w-10 rounded-xl" />
        <div>
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-4 w-40" />
        </div>
      </div>
      <Skeleton className="mt-6 h-9 w-48" />
      <Skeleton className="mt-3 h-4 w-full" />
      <Skeleton className="mt-3 h-4 w-full" />
      <Skeleton className="mt-3 h-4 w-full" />
      <p className="mt-4 text-xs text-fg-subtle">{t(stage === 'controllers' ? 'scanningControllers' : 'scanningCaption')}</p>
    </Card>
  );
}

// The phone row fades its last 2.5rem, so links count as visible only left of the fade.
const FADE_PX = 40;

function NavLinks({ route, className, phone = false }: { route: Route; className: string; phone?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  // In the scrollable phone row, bring the current page's link into view, clear of the fade.
  useEffect(() => {
    const ul = list.current;
    const active = ul?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!ul || !active || ul.scrollWidth <= ul.clientWidth) return;
    const u = ul.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    if (a.left < u.left || a.right > u.right - FADE_PX) ul.scrollLeft += a.left - u.left - 16;
  }, [route]);
  return (
    <ul
      ref={list}
      className={className}
      // Keyboard focus on a half-faded link scrolls it fully into view (scroll padding keeps it out of the fade).
      onFocus={phone ? (e) => e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
    >
      {NAV.map((n) => {
        const active = route === n.page;
        return (
          <li key={n.page} className="shrink-0">
            <Link
              to={PATHS[n.page]}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'whitespace-nowrap rounded-lg px-3 text-sm hover:bg-white/[0.04] hover:text-fg',
                phone ? 'flex min-h-11 items-center' : 'block py-1.5',
                active ? 'bg-white/[0.06] text-fg' : 'text-fg-muted',
              )}
            >
              {t(n.label)}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function App() {
  const route = useRoute();
  // A shared scan link (#a=) belongs to the scanner page only.
  const [input, setInput] = useState(() => (route === 'home' ? readQuery() : ''));
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<Key | null>(null);
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<ScanStage | null>(null);
  const [copyState, setCopyState] = useState<Key | null>(null);
  // Only the latest scan may update the page; a slower earlier scan must not overwrite it.
  const latestScan = useRef(0);
  // A new scan cancels the reads of the one before it.
  const scanAbort = useRef<AbortController | null>(null);
  // The last scanned address, put back into the URL (#a=) whenever the scanner page is shown again.
  const lastScanned = useRef('');
  // Whether the page holds its result, or is still reading it: a link to the same address then scans nothing again.
  const holdsLast = useRef(false);
  const wallet = useWallet();
  const canary = useCanary(CANARY_PAGES.has(route));
  const vaultCanary = useCanary(!SAME_CLUSTER && route === 'vault', VAULT_CLUSTER);
  const tripped = knownCanary((SAME_CLUSTER ? canary : vaultCanary).view)?.tripped ?? false;
  // Where a connected wallet's transactions go from the two pages that use one; the wallet bar shows on no other page.
  // The connection lives in useWallet, so it survives a visit to the others.
  const walletCluster = route === 'vault' ? VAULT_CLUSTER : route === 'bounty' ? CANARY_CLUSTER : null;

  // A page mounts the first time it is opened and then stays mounted (hidden), so scan results,
  // an open vault and form inputs survive switching pages.
  const [visited, setVisited] = useState<ReadonlySet<Route>>(() => new Set([route]));
  if (!visited.has(route)) setVisited(new Set(visited).add(route));

  // null until the first layout effect has run.
  const prevRoute = useRef<Route | null>(null);
  const resultBox = useRef<HTMLDivElement>(null);
  // Layout effect: the jump to the top happens before the new page is painted.
  useLayoutEffect(() => {
    const meta = PAGE_META[route];
    document.title = route === 'home' ? t('pageTitleHome') : `${t(meta.title)} · ${t('pageSuffix')}`;
    const url = route === 'notFound' ? null : SITE_URL + PATHS[route];
    setHeadTag('link[rel="canonical"]', () => newHeadEl('link', 'rel', 'canonical'), 'href', url);
    setHeadTag('meta[property="og:url"]', () => newHeadEl('meta', 'property', 'og:url'), 'content', url);
    setHeadTag('meta[name="robots"]', () => newHeadEl('meta', 'name', 'robots'), 'content', route === 'notFound' ? 'noindex' : null);
    if (prevRoute.current === route) return;
    const firstLoad = prevRoute.current === null;
    prevRoute.current = route;
    // A link to a section of a page (/how#how-we-know), followed in the app or opened directly, opens at that section
    // and moves focus to its heading.
    if (showSection(window.location.hash) || firstLoad) return;
    // Client-side page change: open at the top and move focus to the new page's title for screen readers. A link that
    // brings an address opens the scanner at the result instead, which starts below the first screen.
    if (route === 'home' && readQuery()) resultBox.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    else window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.getElementById(meta.heading)?.focus({ preventScroll: true });
  }, [route]);

  // Fetch the Vault and Bounty panel chunks once the first page is idle, so opening either later is instant.
  useEffect(() => {
    const warm = () => {
      void import('./components/VaultPanel').catch(() => {});
      void import('./components/CanaryPanel').catch(() => {});
    };
    if ('requestIdleCallback' in window) requestIdleCallback(warm);
    else setTimeout(warm, 2000);
  }, []);

  const scan = useCallback(async (raw: string) => {
    const id = ++latestScan.current;
    scanAbort.current?.abort();
    const abort = new AbortController();
    scanAbort.current = abort;
    const detected = detectAddress(raw);
    setResult(null);
    setStage(null);
    if (!detected) {
      holdsLast.current = false;
      setError('invalid');
      setLoading(false);
      return;
    }
    setError(null);
    setInput(detected.value);
    lastScanned.current = detected.value;
    holdsLast.current = true;
    writeQuery(detected.value);
    setLoading(true);
    try {
      // Chain SDKs load on first scan, so the landing page stays light.
      const next: Result =
        detected.chain === 'solana'
          ? {
            chain: 'solana',
            report: await (await import('./lib/solana')).scanSolana(detected.value, {
              signal: abort.signal,
              onStage: (s) => {
                if (id === latestScan.current) setStage(s);
              },
            }),
          }
          : { chain: 'evm', report: await (await import('./lib/evm')).scanEvm(detected.value) };
      if (id === latestScan.current) {
        setResult(next);
        countScan();
      }
    } catch {
      if (id === latestScan.current) {
        holdsLast.current = false;
        setError('networkError');
      }
    } finally {
      if (id === latestScan.current) setLoading(false);
    }
  }, []);

  // The scanner page opens by a page load, a link on another page (/#a=ADDRESS) or the browser's history: a new address
  // in the URL is scanned, and so is the last one when its scan failed; otherwise the last one scanned goes back into
  // it. A layout effect, so the result for another address is never painted first.
  useLayoutEffect(() => {
    if (route !== 'home') return;
    const open = onScannerOpen(window.location.search, window.location.hash, lastScanned.current, holdsLast.current);
    if (open && 'scan' in open) void scan(open.scan);
    else if (open) writeQuery(open.restore);
  }, [route, scan]);

  // A scan link pasted into a tab that already shows the scanner changes only the fragment: no page load, so scan here.
  // writeQuery uses replaceState, which fires no hashchange, so this cannot loop.
  useEffect(() => {
    const onHashChange = () => {
      if (parseRoute(window.location.pathname) !== 'home') return;
      const next = addressOnHashChange(window.location.search, window.location.hash, holdsLast.current ? lastScanned.current : '');
      if (next) void scan(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [scan]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void scan(input);
  };

  const copyLink = async () => {
    try {
      // Built from the scanned address, not the address bar, whose fragment can be edited by hand after a scan.
      const { origin, pathname, search } = window.location;
      await navigator.clipboard.writeText(origin + urlWithAddress(pathname, search, lastScanned.current));
      setCopyState('copied');
    } catch {
      // No Clipboard API (insecure origin, in-app webview) or permission denied.
      setCopyState('copyFailed');
    }
    setTimeout(() => setCopyState(null), 2000);
  };

  const page = (r: Route, node: ReactNode) =>
    visited.has(r) || r === route ? (
      <div key={r} hidden={r !== route}>
        {node}
      </div>
    ) : null;

  return (
    <>
      <a
        href="#main"
        // Move focus without a fragment navigation, so no '#main' lands in the URL or the history.
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-canary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink"
      >
        {t('skipToContent')}
      </a>

      <header className="sticky top-0 z-40 border-b border-line/60 bg-ink/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:px-8">
          <Link to={PATHS.home} aria-label={t('homeLabel')} className="group flex shrink-0 items-center gap-2.5">
            <img
              src="/qanary.svg"
              alt=""
              width={28}
              height={28}
              className="h-7 w-7 transition group-hover:drop-shadow-[0_0_12px_rgb(242_243_245/0.3)]"
            />
            <span className="text-[17px] font-semibold tracking-[-0.02em]">Qanary</span>
          </Link>
          <nav aria-label={t('navLabel')} className="hidden xl:block">
            <NavLinks route={route} className="flex gap-1" />
          </nav>
          {walletCluster && (
            <div className="ml-auto shrink-0">
              <WalletBar w={wallet} cluster={walletCluster} />
            </div>
          )}
        </div>
        {/* Below xl the page links get their own scrollable row, so every page is reachable on phones and the
            header keeps room for a connected wallet (cluster tag, address and disconnect button) at 1024 px. */}
        <nav aria-label={t('navLabel')} className="border-t border-line/60 xl:hidden">
          <NavLinks
            phone
            route={route}
            className="mx-auto flex max-w-6xl gap-1 overflow-x-auto py-1 pl-4 pr-10 scroll-pl-4 scroll-pr-11 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [scrollbar-width:none] sm:pl-6 sm:scroll-pl-6"
          />
        </nav>
      </header>

      <main id="main" tabIndex={-1} className="focus:outline-hidden">
        {page(
          'home',
          <>
            <section id="scan" aria-labelledby="hero-title" className="relative isolate">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_50%_at_50%_-10%,rgb(255_210_63/0.12),transparent)]"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgb(255_255_255/0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.035)_1px,transparent_1px)] bg-size-[48px_48px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
              />
              <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:px-8 lg:pt-24">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-2 rounded-full border border-line bg-panel/60 px-3 py-1 text-xs text-fg-muted">
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-safe motion-safe:animate-pulse" />
                    {DEPLOYMENT.heroLive}
                  </p>
                  <h1
                    id="hero-title"
                    tabIndex={-1}
                    className="mt-6 text-[2.25rem] font-semibold leading-[1.05] tracking-[-0.035em] text-balance focus:outline-hidden sm:text-5xl xl:text-6xl"
                  >
                    {t('heroTitleLead')}{' '}
                    <span className="whitespace-nowrap bg-linear-to-r from-canary to-beak bg-clip-text text-transparent forced-colors:bg-none forced-colors:text-[CanvasText]">
                      {t('heroTitleEm')}
                    </span>
                  </h1>
                  <p className="mt-5 max-w-xl text-[17px] leading-8 text-fg-muted text-pretty">{t('heroSub')}</p>

                  <form
                    role="search"
                    aria-label={t('scan')}
                    onSubmit={onSubmit}
                    className="group mt-8 flex flex-col gap-2 rounded-2xl border border-field bg-panel/80 p-1.5 shadow-card transition-colors focus-within:border-canary focus-within:ring-4 focus-within:ring-canary/15 sm:flex-row sm:items-center"
                  >
                    <label htmlFor="scan-address" className="sr-only">
                      {t('addressLabel')}
                    </label>
                    <div className="flex min-w-0 flex-1 items-center">
                      <Radar className="ml-3 h-5 w-5 shrink-0 text-fg-subtle group-focus-within:text-canary" />
                      <input
                        id="scan-address"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={t('placeholder')}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        enterKeyHint="search"
                        aria-invalid={error === 'invalid'}
                        aria-describedby={error ? 'scan-error' : undefined}
                        className="h-12 min-w-0 flex-1 bg-transparent px-3 font-mono text-sm text-fg placeholder:text-fg-subtle focus:outline-hidden"
                      />
                    </div>
                    <Button type="submit" variant="primary" size="lg" loading={loading} className="w-full sm:w-auto">
                      {t(loading ? 'scanning' : 'scan')}
                    </Button>
                  </form>

                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                    <span>{t('tryLabel')}</span>
                    {EXAMPLES.map((ex) => (
                      <button
                        key={ex.value}
                        type="button"
                        disabled={loading}
                        onClick={() => void scan(ex.value)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-panel/50 px-3 text-fg-muted transition-colors hover:border-canary/50 hover:text-fg disabled:opacity-50 sm:min-h-0 sm:py-1"
                      >
                        <span className="font-mono text-[10px] text-fg-subtle">{ex.chain}</span>
                        {t(ex.label)}
                      </button>
                    ))}
                    <span>{t('evmHint')}</span>
                  </div>

                  <p className="mt-3 flex items-center gap-1.5 text-xs text-fg-subtle">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    {t('scanTrust')}
                  </p>

                  <p role="status" className="sr-only">
                    {loading ? t('scanning') : result ? t('scanDone') : ''}
                  </p>

                  {error && (
                    <div id="scan-error" role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-red-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {t(error)}
                      {error === 'networkError' && (
                        <Button size="sm" onClick={() => void scan(input)}>
                          {t('retry')}
                        </Button>
                      )}
                    </div>
                  )}

                  <div ref={resultBox} className="mt-8 scroll-mt-4 space-y-3" aria-busy={loading}>
                    {loading && !result && <ResultSkeleton stage={stage} />}
                    {result && (
                      <div className="motion-safe:animate-rise">
                        {result.chain === 'solana' ? (
                          <SolanaResult report={result.report} onScan={(a) => void scan(a)} busy={loading} />
                        ) : (
                          <EvmResult report={result.report} />
                        )}
                      </div>
                    )}
                    {result && (
                      <Button variant="ghost" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyLink()}>
                        <span aria-live="polite">{t(copyState ?? 'share')}</span>
                      </Button>
                    )}
                  </div>
                </div>

                <HeroRadar className="hidden lg:sticky lg:top-24 lg:block" />
              </div>
            </section>

            <StatsStrip view={canary.view} />
          </>,
        )}

        {page('atlas', <Atlas />)}

        {page('readiness', <Readiness />)}

        {page('qday', <QdayPage />)}

        {page('how', <HowItWorks />)}

        {page(
          'vault',
          <Section
            id="vault"
            index="02"
            eyebrow={t('vaultEyebrow')}
            title={t('vaultSectionTitle')}
            sub={t('vaultSectionSub')}
            aside={<LiveTag label={tOn(VAULT_CLUSTER, 'liveCluster')} />}
          >
            <Suspense fallback={<PanelFallback />}>
              <VaultPanel w={wallet} canaryTripped={tripped} />
            </Suspense>
          </Section>,
        )}

        {page(
          'bounty',
          <Section
            id="bounty"
            index="03"
            eyebrow={t('bountyEyebrow')}
            title={t('canarySectionTitle')}
            sub={DEPLOYMENT.canarySectionSub}
            aside={<LiveTag label={tOn(CANARY_CLUSTER, 'liveCluster')} />}
          >
            <Suspense fallback={<PanelFallback />}>
              <CanaryPanel w={wallet} view={canary.view} refresh={canary.refresh} />
            </Suspense>
          </Section>,
        )}

        {page('roadmap', <Roadmap />)}

        {page('notFound', <NotFound />)}
      </main>

      <SiteFooter />
    </>
  );
}
