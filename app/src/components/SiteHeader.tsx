import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { t } from '../copy';
import { Link, PATHS, type Route } from '../lib/router';
import { useWatchlist } from '../lib/watchlist';
import { NAV } from '../pages';
import { ChevronDown, Close, Mark, Menu } from './icons';

const MAIN = NAV.filter((n) => !n.more);
const MORE = NAV.filter((n) => n.more);

/** The header of every page. Wide screens show the main pages and a More menu; phones show one menu with all of them.
 *  `onHome` runs when the visitor asks for the scanner while it is already open. `children`: the wallet bar. */
export function SiteHeader({ route, onHome, children }: { route: Route; onHome: () => void; children?: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const watched = useWatchlist().length;
  const open = menu || more;

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setMenu(false);
      setMore(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // One press closes the menu only: the page behind it uses Escape to stop a scan.
      e.stopPropagation();
      close();
      (menu ? menuButton : moreButton).current?.focus();
    };
    // A press or the keyboard focus outside the header closes what is open.
    const onLeave = (e: Event) => {
      if (!header.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onLeave);
    document.addEventListener('focusin', onLeave);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onLeave);
      document.removeEventListener('focusin', onLeave);
    };
  }, [open, menu]);

  const follow = (page: Route) => (e: MouseEvent) => {
    setMenu(false);
    setMore(false);
    // A click that opens a new tab leaves this one as it is.
    if (page === 'home' && route === 'home' && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) onHome();
  };
  const links = (items: typeof NAV) =>
    items.map((n) => (
      <li key={n.page}>
        <Link to={PATHS[n.page]} aria-current={route === n.page ? 'page' : undefined} onClick={follow(n.page)}>
          {t(n.label)}
          {n.page === 'watch' && watched > 0 && <span className="q-count">{watched}</span>}
        </Link>
      </li>
    ));

  return (
    <header ref={header} className="q-header" data-wallet={children ? '' : undefined}>
      <div className="q-wrap">
        <Link to={PATHS.home} aria-label={t('homeLabel')} onClick={follow('home')} className="q-logo">
          <Mark />
          <span>Qanary</span>
        </Link>
        <nav id="site-nav" aria-label={t('navLabel')} className="q-nav" data-open={menu ? '' : undefined}>
          <ul>
            {links(MAIN)}
            <li>
              <button
                ref={moreButton}
                type="button"
                aria-expanded={more}
                aria-controls="site-more"
                data-current={MORE.some((n) => n.page === route) ? '' : undefined}
                onClick={() => setMore((m) => !m)}
                className="q-more"
              >
                {t('navMore')} <ChevronDown />
              </button>
              <ul id="site-more" data-open={more ? '' : undefined} className="q-pop">
                {links(MORE)}
              </ul>
            </li>
          </ul>
        </nav>
        {children}
        <button ref={menuButton} type="button" aria-label={t('navMenu')} aria-expanded={menu} aria-controls="site-nav" onClick={() => setMenu((m) => !m)} className="q-menu">
          {menu ? <Close className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
    </header>
  );
}
