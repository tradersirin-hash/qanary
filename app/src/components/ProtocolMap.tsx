import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { t } from '../copy';
import { ATLAS, protocolsOn, PROGRAMS } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import { short } from '../lib/format';
import { followUrl, WATCH_BOT } from '../lib/links';
import { Link, PATHS, protocolPath, useHash } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import { isMultisig, typeName } from './atlasFacts';
import { firstProgram, mapHash, placeOf, programName, shortName, startPlace, wirePath, type Box, type Place } from './atlasMap';
import { ArrowRight, Diamond } from './icons';
import { BotLink, WatchAllButton, WatchButton } from './WatchButton';

/** The place the map shows, and a way to move it. It is kept in the URL's fragment, so a place can be linked to; another
 *  fragment, such as a protocol's entry, leaves the map where it was. */
export function usePlace(): [Place, (next: Place) => void] {
  const named = placeOf(useHash());
  const [kept, setKept] = useState(() => named ?? startPlace());
  if (named && (named.protocol !== kept.protocol || named.program !== kept.program)) setKept(named);
  const go = (next: Place) => {
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', pathname + search + mapHash(next.protocol.slug, next.program.id));
    setKept(next);
  };
  return [named ?? kept, go];
}

export function ProtocolSelect({ place, go }: { place: Place; go: (next: Place) => void }) {
  return (
    <select
      aria-label={t('mapProtocol')}
      value={place.protocol.slug}
      onChange={(e) => {
        const protocol = ATLAS.protocols.find((p) => p.slug === e.target.value)!;
        go({ protocol, program: firstProgram(protocol) });
      }}
      className="q-select"
    >
      {ATLAS.protocols.map((p) => (
        <option key={p.slug} value={p.slug}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/** One program between the protocol it was chosen from and the others that run or use it. `ids`: the start of its heading ids,
 *  as the Atlas and a protocol's page can be mounted together. `follow`: false on the protocol's own page, which has the
 *  Follow button itself and needs no link to itself. */
export function ProtocolMap({ place: { protocol, program }, go, ids = 'map', follow = true }: { place: Place; go: (next: Place) => void; ids?: string; follow?: boolean }) {
  const graph = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);
  const choices = useRef<HTMLUListElement>(null);
  const [wires, setWires] = useState<string[]>([]);
  const peers = protocolsOn(program.id).filter((p) => p !== protocol);
  const c = program.control;
  const runs = protocol.programs.some((x) => x.id === program.id && x.relation === 'own');
  const scanLink = `${PATHS.home}${addressHash(program.id)}`;

  // The lines join boxes whose places the browser decides, so they are measured once these are laid out and again
  // whenever the map changes its size.
  useLayoutEffect(() => {
    const el = graph.current!;
    const draw = () => {
      const corner = el.getBoundingClientRect();
      const box = (node: Element): Box => {
        const r = node.getBoundingClientRect();
        return { left: r.left - corner.left, top: r.top - corner.top, width: r.width, height: r.height };
      };
      const stacked = matchMedia('(max-width: 780px)').matches;
      const target = box(el.querySelector('.q-target')!);
      const branches = [...el.querySelectorAll('.q-peer')].map((peer) => wirePath(target, box(peer), stacked, true));
      setWires([wirePath(box(origin.current!), target, stacked, false), ...branches]);
    };
    draw();
    const size = new ResizeObserver(draw);
    size.observe(el);
    return () => size.disconnect();
  }, [protocol, program]);

  // The chosen program stays in view in its list: a column on a wide screen, a row on a small one.
  useLayoutEffect(() => {
    const list = choices.current!;
    const item = list.querySelector<HTMLElement>('[aria-pressed="true"]')?.parentElement;
    if (!item) return;
    const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = item;
    if (x < list.scrollLeft || x + w > list.scrollLeft + list.clientWidth) list.scrollLeft = x - 10;
    if (y < list.scrollTop || y + h > list.scrollTop + list.clientHeight) list.scrollTop = y - list.clientHeight / 2;
  }, [protocol, program]);

  return (
    <div>
      <div className="q-atlasgrid">
        <section aria-labelledby={`${ids}-programs`} className="q-panel q-catalog">
          <div className="q-panelhead">
            <h2 id={`${ids}-programs`} className="q-h2">
              {t('censusStatPrograms')}
            </h2>
            <span className="q-token">{protocol.programs.length}</span>
          </div>
          <ul ref={choices} className="q-choices">
            {protocol.programs.map(({ id }, i) => {
              const option = PROGRAMS.get(id)!;
              const linked = protocolsOn(id).length;
              return (
                <li key={id}>
                  <button type="button" aria-pressed={option === program} onClick={() => go({ protocol, program: option })} className="q-choice">
                    <span aria-hidden>{String(i + 1).padStart(2, '0')}</span>
                    <b>{programName(option)}</b>
                    {linked > 1 && <small>{t('mapLinked', { n: linked })}</small>}
                  </button>
                </li>
              );
            })}
          </ul>
          <WatchAllButton ids={protocol.programs.map((x) => x.id)} />
          {follow && WATCH_BOT && FOLLOW.protocols[protocol.slug] && <BotLink href={followUrl(WATCH_BOT, protocol.slug)} label={t('atlasFollow')} name={protocol.name} />}
          {follow && (
            <Link to={protocolPath(protocol.slug)} className="q-action">
              {t('protocolPage')}
              <span className="sr-only">: {protocol.name}</span> <ArrowRight />
            </Link>
          )}
        </section>

        <section aria-labelledby={`${ids}-connections`} className="q-panel q-graphpanel">
          <div className="q-panelhead">
            <h2 id={`${ids}-connections`} className="q-h2">
              {t('mapConnections')}
            </h2>
            <span className="q-token">{t('mapLinked', { n: peers.length + 1 })}</span>
          </div>
          <div ref={graph} className="q-graph">
            <svg aria-hidden className="q-wires">
              {wires.map((d, i) => (
                <g key={i}>
                  <path d={d} />
                  <path d={d} data-flow="" />
                </g>
              ))}
            </svg>
            <div ref={origin} tabIndex={-1} className="q-node q-origin focus:outline-hidden">
              <span aria-hidden className="q-monogram">
                {shortName(protocol)[0]}
              </span>
              <b>{shortName(protocol)}</b>
              <small>{t(runs ? 'atlasOwn' : 'atlasUses')}</small>
            </div>
            <Link to={scanLink} className="q-node q-target">
              <span className="sr-only">{t('atlasOpenScan')}: </span>
              <Diamond />
              <b>{programName(program)}</b>
              <small aria-hidden>{short(program.id)} ↗</small>
            </Link>
            <div className="q-peers">
              {peers.length === 0 && <small>{t('mapNoPeers')}</small>}
              {peers.map((peer) => (
                <button
                  key={peer.slug}
                  type="button"
                  title={peer.name}
                  onClick={() => {
                    // The pressed button leaves the map, so the focus goes to the box its protocol moves into.
                    flushSync(() => go({ protocol: peer, program }));
                    origin.current?.focus({ preventScroll: true });
                  }}
                  className="q-node q-peer"
                >
                  {shortName(peer)} <span aria-hidden>↗</span>
                </button>
              ))}
            </div>
          </div>
          <div className="q-graphfooter">
            <div>
              <strong>
                {typeName(c)}
                {isMultisig(c) && ` · ${t('censusOf', { n: c.threshold, total: c.voters })}`}
              </strong>
              <small>
                {t('mapControl')}
                {c.evidence === 'inferred' && ` · ${t('atlasInferred')}`}
              </small>
            </div>
            <div className="q-actions">
              <WatchButton id={program.id} />
              <Link to={scanLink} className="q-action q-action-primary">
                {t('mapReport')}
                <span className="sr-only">: {programName(program)}</span> <ArrowRight />
              </Link>
            </div>
          </div>
        </section>
      </div>
      <p className="q-foot">{t('mapFoot')}</p>
    </div>
  );
}
