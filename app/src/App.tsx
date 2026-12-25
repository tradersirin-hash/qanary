import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { CanaryArt } from './canary/CanaryArt';
import { Atlas } from './components/Atlas';
import { Developers } from './components/Developers';
import { runnerOf } from './components/atlasFacts';
import { shortName } from './components/atlasMap';
import { EvmResult } from './components/EvmResult';
import { HowItWorks } from './components/HowItWorks';
import { Keys } from './components/Keys';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Copy, Lock, Search, ShieldCheck } from './components/icons';
import { NotFound } from './components/NotFound';
import { Overview } from './components/Overview';
import { QdayPage } from './components/PqStatus';
import { ProtocolPage } from './components/ProtocolPage';
import { Readiness } from './components/Readiness';
import { REPORT_TITLE } from './components/ReportHead';
import { Roadmap } from './components/Roadmap';
import { ShareButton } from './components/ShareCard';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { SolanaResult } from './components/SolanaResult';
import { StatsStrip } from './components/StatsStrip';
import { Toaster } from './components/Toast';
import { Button, LiveTag, Section } from './components/ui';
import { WalletBar } from './components/WalletBar';
import { Watch } from './components/Watch';
import { FollowLink, WatchButton } from './components/WatchButton';
import { Weekly } from './components/Weekly';
import { DEPLOYMENT, t, tOn, type Key } from './copy';
import { CANARY_CLUSTER, VAULT_CLUSTER } from './lib/constants';
import { detectAddress } from './lib/detect';
import type { EvmReport } from './lib/evm';
import { canFollow } from './lib/follow';
import { SITE_URL } from './lib/links';
import { Link, parseRoute, pathOf, protocolPath, showSection, useLocation, type Route } from './lib/router';
import { countScan } from './lib/scanCount';
import { addressFromUrl, addressOnHashChange, onScannerOpen, urlWithAddress } from './lib/scanLink';
import type { ScanStage, SolanaReport } from './lib/solana';
import { knownCanary, useCanary } from './lib/useCanary';
import { useWallet } from './lib/useWallet';
import { PAGE_META, pageTitle } from './pages';

// The Vault and Bounty panels pull in @solana/kit, bip39 and LM-OTS; they load as their own chunks.
const VaultPanel = lazy(() => import('./components/VaultPanel').then((m) => ({ default: m.VaultPanel })));
const CanaryPanel = lazy(() => import('./components/CanaryPanel').then((m) => ({ default: m.CanaryPanel })));
const PanelFallback = () => <div className="h-72 rounded-card border border-line bg-panel motion-safe:animate-pulse" />;

type Result = { chain: 'solana'; report: SolanaReport } | { chain: 'evm'; report: EvmReport };

// Neutral examples, one of each kind: a program upgraded through a program-derived address, the wrapped SOL mint
// (no mint or freeze authority) and the Associated Token Account program, owned by BPFLoader2, an older loader with
// no upgrade instruction. (The SPL Token program moved to the upgradeable loader through a feature gate.)
const EXAMPLES: { label: Key; value: string }[] = [
  { label: 'exJupiter', value: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' },
  { label: 'exWsolMint', value: 'So11111111111111111111111111111111111111112' },
  { label: 'exAtaProgram', value: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' },
];

/** The scanned address in the page's URL (#a=, or an older link's ?a=). */
function readQuery(): string {
  return addressFromUrl(window.location.search, window.location.hash);
}

/** Puts `value` into the URL's fragment (#a=), which the browser never sends to a server; '' removes it. With `push` a
 *  change is a new step in the browser's history, so Back leaves a report the way it leaves a page. */
function writeQuery(value: string, push = false) {
  const { pathname, search } = window.location;
  const url = urlWithAddress(pathname, search, value);
  if (push && value !== readQuery()) window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}

const toTop = () => window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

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

export default function App() {
  const { route, slug } = useLocation();
  const path = pathOf({ route, slug });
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

  // undefined until the first layout effect has run; null for the not-found page. Two protocols are one route and two pages.
  const prevPath = useRef<string | null | undefined>(undefined);
  // Layout effect: the jump to the top happens before the new page is painted.
  useLayoutEffect(() => {
    document.title = pageTitle({ route, slug });
    const url = path && SITE_URL + path;
    setHeadTag('link[rel="canonical"]', () => newHeadEl('link', 'rel', 'canonical'), 'href', url);
    setHeadTag('meta[property="og:url"]', () => newHeadEl('meta', 'property', 'og:url'), 'content', url);
    setHeadTag('meta[name="robots"]', () => newHeadEl('meta', 'name', 'robots'), 'content', route === 'notFound' ? 'noindex' : null);
    if (prevPath.current === path) return;
    const firstLoad = prevPath.current === undefined;
    prevPath.current = path;
    // A link to a section of a page (/how#how-we-know), followed in the app or opened directly, opens at that section
    // and moves focus to its heading.
    if (showSection(window.location.hash) || firstLoad) return;
    // Client-side page change: open at the top and move focus to the new page's title for screen readers. On the scanner
    // page that is the title of the report it still shows.
    toTop();
    const heading = (route === 'home' && document.getElementById(REPORT_TITLE)) || document.getElementById(PAGE_META[route].heading);
    heading?.focus({ preventScroll: true });
  }, [route, slug, path]);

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
    writeQuery(detected.value, true);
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

  /** Back to the empty scanner: stops a running scan and drops the report. */
  const reset = useCallback(() => {
    latestScan.current++;
    scanAbort.current?.abort();
    lastScanned.current = '';
    holdsLast.current = false;
    setResult(null);
    setError(null);
    setLoading(false);
  }, []);

  const cancel = useCallback(() => {
    reset();
    writeQuery('');
    document.getElementById('scan-address')?.focus({ preventScroll: true });
  }, [reset]);

  const newScan = () => {
    // The form is hidden behind the report; it has to be back before it can take the focus.
    flushSync(() => {
      reset();
      setInput('');
    });
    writeQuery('', true);
    toTop();
    document.getElementById('scan-address')?.focus({ preventScroll: true });
  };

  // Escape stops a running scan.
  useEffect(() => {
    if (!loading) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && parseRoute(window.location.pathname) === 'home') cancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [loading, cancel]);

  // A finished report takes the place of the form: it opens at its top, with the focus on its title.
  useLayoutEffect(() => {
    if (!result || parseRoute(window.location.pathname) !== 'home') return;
    toTop();
    document.getElementById(REPORT_TITLE)?.focus({ preventScroll: true });
  }, [result]);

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
  // The browser's Back button can also take the address away, which closes the report. writeQuery fires no hashchange,
  // so this cannot loop.
  useEffect(() => {
    const onHashChange = () => {
      if (parseRoute(window.location.pathname) !== 'home') return;
      const next = addressOnHashChange(window.location.search, window.location.hash, holdsLast.current ? lastScanned.current : '');
      if (next) void scan(next);
      else if (!window.location.hash) reset();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [scan, reset]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // A second press while the same address is being read would only start the read again.
    if (loading && input.trim() === lastScanned.current) return;
    void scan(input);
  };

  /** A scan started from a report: the form with the running scan comes back at the top of the page. */
  const scanFromReport = (address: string) => {
    toTop();
    void scan(address);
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

  const program = result?.chain === 'solana' && result.report.kind === 'program' ? result.report : null;
  const listed = program && runnerOf(program.address);
  const followable = result?.chain === 'solana' && canFollow(result.report) ? result.report.address : null;
  const reportActions = (
    <>
      {program && <WatchButton id={program.address} />}
      {followable && <FollowLink id={followable} />}
      <button type="button" onClick={() => void copyLink()} className="q-action">
        {copyState === 'copied' ? <Check /> : <Copy />}
        <span aria-live="polite">{t(copyState ?? 'share')}</span>
      </button>
      {program && <ShareButton report={program} />}
      {listed && (
        <Link to={protocolPath(listed.slug)} className="q-action">
          {t('protocolReport', { protocol: shortName(listed) })} <ArrowRight />
        </Link>
      )}
    </>
  );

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

      <SiteHeader route={route} onHome={() => result && newScan()}>
        {walletCluster && (
          <div className="ml-auto shrink-0">
            <WalletBar w={wallet} cluster={walletCluster} />
          </div>
        )}
      </SiteHeader>

      <main id="main" tabIndex={-1} className="focus:outline-hidden">
        {page(
          'home',
          <>
            <div hidden={result !== null}>
              <section id="scan" aria-labelledby="hero-title" className="q-wrap q-hero" data-scanning={loading ? '' : undefined} aria-busy={loading}>
                <div className="q-content">
                  <p className="q-tag">
                    <ShieldCheck />
                    {t('heroTag')}
                  </p>
                  <h1 id="hero-title" tabIndex={-1} className="q-h1 focus:outline-hidden">
                    {t('heroTitleLead')} <em>{t('heroTitleEm')}</em>
                  </h1>
                  <p className="q-lead">{t('heroSub')}</p>

                  <form role="search" aria-label={t('scan')} onSubmit={onSubmit} className="q-field">
                    <label htmlFor="scan-address" className="sr-only">
                      {t('addressLabel')}
                    </label>
                    <Search />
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
                    />
                    <button type="submit" aria-disabled={loading} className="q-scan">
                      {t(loading ? 'scanning' : 'scan')}
                      {!loading && <ArrowRight />}
                    </button>
                  </form>

                  <div className="q-try">
                    <span>{t('tryLabel')}</span>
                    {EXAMPLES.map((ex) => (
                      <button key={ex.value} type="button" disabled={loading} onClick={() => void scan(ex.value)} className="disabled:opacity-50">
                        {t(ex.label)}
                      </button>
                    ))}
                    <span>{t('evmHint')}</span>
                  </div>

                  {loading ? (
                    <div className="q-trust">
                      <span aria-hidden className="q-turn" />
                      <span>{t(stage === 'controllers' ? 'scanningControllers' : 'scanningCaption')}</span>
                      <button type="button" onClick={cancel} className="q-action q-action-small ml-2">
                        {t('scanCancel')}
                      </button>
                    </div>
                  ) : (
                    <p className="q-trust">
                      <Lock />
                      {t('scanTrust')}
                    </p>
                  )}

                  {error && (
                    <div id="scan-error" role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-red-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1">{t(error)}</span>
                      {error === 'networkError' && (
                        <Button size="sm" onClick={() => void scan(input)}>
                          {t('retry')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <CanaryArt />
              </section>
              <Overview />
              <StatsStrip view={canary.view} />
            </div>

            <p role="status" className="sr-only">
              {loading ? t('scanning') : result ? t('scanDone') : ''}
            </p>

            {result && (
              <div className="q-wrap q-stage q-enter">
                <button type="button" onClick={newScan} className="q-back">
                  <ArrowLeft /> {t('scanNew')}
                </button>
                {result.chain === 'solana' ? (
                  <SolanaResult report={result.report} onScan={scanFromReport} busy={loading} actions={reportActions} />
                ) : (
                  <EvmResult report={result.report} actions={reportActions} />
                )}
              </div>
            )}
          </>,
        )}

        {page('atlas', <Atlas />)}
        {page('keys', <Keys />)}

        {page('protocol', <ProtocolPage />)}

        {page('readiness', <Readiness />)}

        {page('qday', <QdayPage />)}

        {page('watch', <Watch />)}

        {page('weekly', <Weekly />)}

        {page('how', <HowItWorks />)}

        {page(
          'vault',
          <Section
            id="vault"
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

        {page('developers', <Developers />)}

        {page('notFound', <NotFound />)}
      </main>

      <SiteFooter />
      <Toaster />
    </>
  );
}
