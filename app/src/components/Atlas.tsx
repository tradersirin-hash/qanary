import { Fragment, useEffect, useRef, useState, type ReactNode, type ToggleEvent } from 'react';
import { flushSync } from 'react-dom';
import { t } from '../copy';
import { ATLAS, GROUPS, type Control, type Program, type Protocol } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import { CHECKED } from '../data/qday';
import { longDate, short, utcMinute } from '../lib/format';
import { followUrl, REGISTRY_URL, REPO_URL, solscan, WATCH_BOT } from '../lib/links';
import { Link, parseRoute, PATHS, protocolPath, sectionId, showSection } from '../lib/router';
import { addressHash } from '../lib/scanLink';
import type { scanSolana } from '../lib/solana';
import {
  approvalNotes,
  approvalText,
  changeLines,
  changes,
  checkProgram,
  COMPARED,
  controlBlocks,
  deployText,
  entryHash,
  followText,
  isMultisig,
  matchProtocols,
  sharedKeyLines,
  sharedPrograms,
  signersText,
  SINCE,
  timeLockText,
  typeName,
  type Change,
  type Check,
  type ControlBlock,
  type Shared,
} from './atlasFacts';
import { ArrowRight, ArrowUpRight, Branch, Check as CheckIcon, ChevronRight, Info, Key as KeyIcon, Lock } from './icons';
import { ProgramHistory } from './ProgramHistory';
import { ProtocolMap, ProtocolSelect, usePlace } from './ProtocolMap';
import {
  AddressChip, Badge, Button, buttonClass, Callout, Card, cn, DotList, ExternalLink, FIELD, FIELD_LABEL, INLINE_LINK, NOTE, Part, PROSE, rich, Section, Spinner, Stat, StatGrid, StatusRow,
} from './ui';

const EYEBROW = 'font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle';
const SOLGOV_URL = 'https://solgov.xyz';

const SLUGS: ReadonlySet<string> = new Set(ATLAS.protocols.map((p) => p.slug));
const of = (part: number, total: number) => t('censusOf', { n: part, total });

/** Puts the place the visitor is at into the URL: a protocol's entry, or none. Back from another page then returns to it;
 *  without a fragment the browser restores the scroll position itself. Does nothing once another page is open. */
function markPlace(next: string) {
  const { pathname, search, hash } = window.location;
  if (parseRoute(pathname) === 'atlas' && next !== hash) window.history.replaceState(null, '', pathname + search + next);
}

/** Opens the scanner on a program and scans it, without reloading the page. `entry`: the slug of the entry it stands in. */
function ScanLink({ program, entry }: { program: Pick<Program, 'id' | 'label'>; entry?: string }) {
  return (
    <Link
      to={`${PATHS.home}${addressHash(program.id)}`}
      onClick={() => markPlace(entry ? `#${entry}` : '')}
      aria-label={t('atlasOpenScanLabel', { program: program.label })}
      className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap text-xs font-semibold text-canary hover:underline sm:min-h-8"
    >
      {t('atlasOpenScan')} <span aria-hidden>→</span>
    </Link>
  );
}

/** The controller's kind and address, marked when it was inferred. */
function ControlName({ control, address }: { control: Control; address: string | null }) {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
      {typeName(control)}
      {address && <AddressChip value={address} href={solscan(address)} />}
      {control.evidence === 'inferred' && <Badge tone="muted" label="atlasInferred" />}
    </p>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Programs several protocols rely on

/** A threshold as dots: as many filled as must approve, out of those that can. The text above it says the same. */
function Dots({ m, n }: { m: number; n: number }) {
  return (
    <span aria-hidden className="mt-2 flex flex-wrap gap-1">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={cn('h-2.5 w-2.5 rounded-full ring-1 ring-inset', i < m ? 'bg-fg ring-fg' : 'ring-fg-subtle')} />
      ))}
    </span>
  );
}

// The lines of a card's map. The program is its root; who can upgrade it and who relies on it are its two branches. On a
// phone both hang from one rail on the left. From lg on they stand side by side under the program, the first one 22rem
// wide: its line drops straight down, and the second one's leaves that line to the right and then drops.
const BRANCH = 'relative pl-8 pt-4 before:absolute before:left-3 before:top-0 before:border-fg-subtle/80 lg:pl-0 lg:pt-10';
const BRANCH_WHO = cn(
  BRANCH,
  'before:h-full before:border-l after:absolute after:left-3 after:top-10 after:w-5 after:border-t after:border-fg-subtle/80',
  'lg:before:left-8 lg:before:h-10 lg:after:hidden',
);
const BRANCH_RELY = cn(
  BRANCH,
  'before:h-10 before:w-5 before:rounded-bl-xl before:border-b before:border-l',
  'lg:before:-left-[22rem] lg:before:top-5 lg:before:h-5 lg:before:w-[24rem] lg:before:rounded-bl-none lg:before:rounded-tr-xl lg:before:border-b-0 lg:before:border-l-0 lg:before:border-r lg:before:border-t',
);
const NODE = 'rounded-xl border border-line bg-ink-2 p-4';
const TWIG = 'relative pl-5 before:absolute before:left-0 before:top-0 before:border-l before:border-fg-subtle/80 after:absolute after:left-0 after:top-1/2 after:w-3.5 after:border-t after:border-fg-subtle/80';

/** One shared program as a map: the program, who can upgrade it, and the protocols that rely on it. */
function SharedCard({ shared: { program, protocols }, onOpen }: { shared: Shared; onOpen: () => void }) {
  const c = program.control;
  const group = c.group ? GROUPS.get(c.group)! : null;
  const n = protocols.length;
  const title = `shared-${program.id}`;
  const deployed = deployText(program);
  const lock = timeLockText(c);
  const keyLines = group ? sharedKeyLines(group) : [];
  const notes = approvalNotes(c);
  const also = group ? group.programs.length - 1 : 0;
  return (
    <Card>
      <article aria-labelledby={title}>
        <div className="rounded-xl border border-fg-subtle/60 bg-panel-2 p-4">
          <p className={EYEBROW}>{t('programLabel')}</p>
          <h3 id={title} className="mt-1 text-lg font-semibold leading-snug tracking-tight text-balance">
            {program.label}
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <AddressChip value={program.id} href={solscan(program.id)} />
            {deployed && <span className="text-xs text-fg-muted">{deployed}</span>}
          </div>
        </div>
        <div className="lg:grid lg:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-8">
          <div className={cn(BRANCH_WHO, 'lg:row-span-2')}>
            <div className={NODE}>
              <h4 className={EYEBROW}>{t('atlasWho')}</h4>
              <ControlName control={c} address={group?.address ?? null} />
              <p className="mt-3 text-xl font-semibold tracking-tight">{approvalText(c)}</p>
              {isMultisig(c) && <Dots m={c.threshold} n={c.voters} />}
              {lock && (
                <p className="mt-3 flex gap-2 text-sm leading-5 text-fg-muted">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                  {lock}
                </p>
              )}
              {notes.length > 0 && <DotList dense className={cn('mt-3', NOTE)} items={notes} />}
              {(keyLines.length > 0 || also > 0) && (
                <ul className="mt-4 space-y-2 border-t border-line pt-3 text-[13px] leading-5 text-fg-muted">
                  {keyLines.map((line) => (
                    <li key={line} className="flex gap-2">
                      <KeyIcon className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                      <span className="min-w-0">{line}</span>
                    </li>
                  ))}
                  {also > 0 && (
                    <li className="flex gap-2">
                      <Branch className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                      <span className="min-w-0">{t('atlasAlsoControls', { n: also })}</span>
                    </li>
                  )}
                </ul>
              )}
            </div>
          </div>
          <div className={BRANCH_RELY}>
            <div className={NODE}>
              <h4 className={EYEBROW}>{t('atlasRely', { n })}</h4>
              <ul className="mt-2 sm:grid sm:grid-cols-2 sm:gap-x-6">
                {protocols.map(({ protocol, runs }, i) => (
                  // The rail ends at the last entry of its column: one column on a phone, two from sm on.
                  <li key={protocol.slug} className={cn(TWIG, i === n - 1 ? 'before:h-1/2' : i === n - 2 ? 'before:h-full sm:before:h-1/2' : 'before:h-full')}>
                    <Link
                      to={`${PATHS.atlas}#${protocol.slug}`}
                      onClick={onOpen}
                      className="flex min-h-11 flex-wrap items-center gap-x-2 py-1.5 text-sm text-fg hover:text-canary sm:min-h-9"
                    >
                      <span className="underline decoration-line-strong underline-offset-4">{protocol.name}</span>
                      {runs && <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-fg-muted ring-1 ring-inset ring-white/10">{t('atlasRunsIt')}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
              {!protocols.some((p) => p.runs) && <p className={cn('mt-2', NOTE)}>{t('atlasNoRunner')}</p>}
            </div>
          </div>
          <LiveCheck program={program} title={title} />
        </div>
      </article>
    </Card>
  );
}

/** Scan's read. The chain SDK loads on the first check, as it does on the first scan. */
const readProgram: typeof scanSolana = async (address, options) => (await import('../lib/solana')).scanSolana(address, options);

/** Runs Scan's read of the program in this browser and says whether it still agrees with the card. `title`: the id of the
 *  card's heading, which tells the buttons of two cards apart for a screen reader. */
export function LiveCheck({ program, title }: { program: Program; title: string }) {
  const [state, setState] = useState<'idle' | 'reading' | 'failed' | Check>('idle');
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const run = async () => {
    // A disabled button would lose the keyboard focus, so it stays enabled and a second press does nothing.
    if (running.current) return;
    const abort = new AbortController();
    running.current = abort;
    setState('reading');
    const result = await checkProgram(program, program.control.group ? GROUPS.get(program.control.group)! : null, readProgram, abort);
    running.current = null;
    setState(result);
  };

  const reading = state === 'reading';
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          size="sm"
          icon={reading && <Spinner />}
          aria-disabled={reading || undefined}
          aria-busy={reading || undefined}
          aria-describedby={title}
          className={cn(reading && 'cursor-progress opacity-60')}
          onClick={() => void run()}
        >
          {t(reading ? 'atlasChecking' : state === 'idle' ? 'atlasCheck' : 'atlasCheckAgain')}
        </Button>
        <ScanLink program={program} />
      </div>
      <div role="status">
        {reading && <span className="sr-only">{t('atlasChecking')}</span>}
        {state !== 'idle' && state !== 'reading' && <CheckResult check={state} />}
      </div>
    </div>
  );
}

const CHECK_TITLE = { same: 'atlasCheckSame', differs: 'atlasCheckDiffers', partial: 'atlasCheckPartial', not_read: 'atlasCheckFailed' } as const;

/** What a live check found. Blue or grey whatever the result: a change is a fact, not a warning. */
export function CheckResult({ check }: { check: Check | 'failed' }) {
  const result = check === 'failed' ? 'not_read' : check.result;
  const Icon = result === 'same' ? CheckIcon : Info;
  return (
    <div className="mt-3 rounded-xl border border-line bg-ink-2 p-4">
      <p className="flex gap-2 text-sm font-medium leading-5 text-fg">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-info" />
        <span className="min-w-0">{t(CHECK_TITLE[result])}</span>
      </p>
      {check !== 'failed' && check.facts.length > 0 && (
        <>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs leading-5 sm:grid-cols-2">
            {check.facts.map((f) => (
              <div key={f.label} className="flex flex-wrap gap-x-2">
                <dt className="text-fg-subtle">{t(f.label)}:</dt>
                <dd className={f.state === 'differs' ? 'font-semibold text-fg' : 'text-fg-muted'}>
                  {f.state === 'differs' ? t('atlasCheckDiff', { now: f.now, before: f.before }) : f.now}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs leading-5 text-fg-subtle">
            {t('atlasCheckAt', { slot: check.slot.toLocaleString('en-US'), time: utcMinute(check.at) ?? '' })}
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Look up a protocol

/** Facts in one line with a dot between them, no line without facts. The dot stays with the fact before it, so no wrapped
 *  line starts with one. */
function Facts({ className, items }: { className: string; items: ReactNode[] }) {
  if (items.length === 0) return null;
  return (
    <p className={className}>
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && '\u00a0· '}
          {item}
        </Fragment>
      ))}
    </p>
  );
}

const changed = (text: string, isNew: boolean) => (isNew ? <span className="text-sky-300">{text}</span> : text);

function ProgramRow({ program, runs, entry }: { program: Program; runs: boolean; entry: string }) {
  const deployed = deployText(program);
  const since = { since: SINCE };
  const { changes: c } = program;
  return (
    <li className="px-4 py-3 sm:flex sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium text-fg">{program.label}</p>
        <Facts className={cn('mt-1', NOTE)} items={[t(runs ? 'atlasOwn' : 'atlasUses'), ...(deployed ? [deployed] : [])]} />
        {c && (
          <Facts
            className={NOTE}
            items={[
              ...(deployed ? [changed(t(c.redeployed ? 'atlasRedeployedSince' : 'atlasNotRedeployedSince', since), c.redeployed)] : []),
              // A program that had no upgrade authority and has none now has no "same" one.
              ...(c.authority || program.authority ? [changed(t(c.authority ? 'atlasNewAuthority' : 'atlasSameAuthority', since), c.authority !== null)] : []),
            ]}
          />
        )}
      </div>
      <div className="mt-2 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 sm:mt-0">
        <AddressChip value={program.id} href={solscan(program.id)} />
        <ScanLink program={program} entry={entry} />
      </div>
    </li>
  );
}

/** Some of a protocol's programs, under the controller that can upgrade them. `entry`: the protocol's slug. `level`: h3 on the
 *  protocol's own page, where no name stands between the part's title and the block. */
export function Block({ block: { control, address, group, programs }, entry, level: Heading = 'h4' }: { block: ControlBlock; entry: string; level?: 'h3' | 'h4' }) {
  const lock = timeLockText(control);
  const signers = group && signersText(group);
  const notes = [
    ...approvalNotes(control),
    ...(control.kind === 'program' ? [t('atlasInferredNote')] : []),
    ...(signers ? [signers] : []),
    ...(group ? sharedKeyLines(group) : []),
  ];
  return (
    <div className="border-t border-line px-4 py-5 sm:px-5">
      <Heading className={EYEBROW}>{t(programs.length > 1 ? 'atlasWhoMany' : 'atlasWho')}</Heading>
      <ControlName control={control} address={address} />
      <Facts className="mt-1.5 text-sm leading-6 text-fg-muted" items={[approvalText(control), ...(lock ? [lock] : [])]} />
      {notes.length > 0 && <DotList dense className={cn('mt-2', NOTE)} items={notes} />}
      <ul className="mt-4 divide-y divide-line/60 rounded-xl border border-line bg-ink-2">
        {programs.map(({ program, runs }) => (
          <ProgramRow key={program.id} program={program} runs={runs} entry={entry} />
        ))}
      </ul>
    </div>
  );
}

/** What holds for every Follow button, once above the entries. `bot`: the bot's username. Like FollowBlock, it renders nothing
 *  while the site names no bot. */
export function FollowNote({ bot = WATCH_BOT }: { bot?: string | null }) {
  return bot && <p className={cn('mt-3 max-w-3xl', NOTE)}>{t('atlasFollowNote', { limit: FOLLOW.addresses_per_chat })}</p>;
}

/** A link that opens the Watch bot in Telegram to follow the protocol's programs and stake pools, with what that covers. */
export function FollowBlock({ protocol, bot = WATCH_BOT }: { protocol: Protocol; bot?: string | null }) {
  const counts = FOLLOW.protocols[protocol.slug];
  if (!bot || !counts) return null;
  const notes = [
    ...(counts.pools > 0 ? [t('atlasFollowPoolNote', { slug: protocol.slug })] : []),
    ...(counts.programs < protocol.programs.length ? [t('atlasFollowLeftOut')] : []),
  ];
  return (
    <div className="border-t border-line px-4 py-4 sm:px-5">
      <a href={followUrl(bot, protocol.slug)} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}>
        {t('atlasFollow')}
        <span className="sr-only">
          {t('atlasFollowName', { protocol: protocol.name })} {t('opensNewTab')}
        </span>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
      </a>
      <p className={cn('mt-3', PROSE)}>{t('atlasFollowWhat', { what: followText(counts) })}</p>
      {notes.length > 0 && <p className={cn('mt-2 max-w-3xl', NOTE)}>{notes.join(' ')}</p>}
    </div>
  );
}

/** Keeps the URL on the entry opened last, so that its link can be copied. */
const onEntryToggle = ({ currentTarget: entry }: ToggleEvent<HTMLDetailsElement>) => markPlace(entryHash(window.location.hash, entry.id, entry.open));

/** A protocol's entry. Its id is the slug, so /atlas#kamino opens it and focuses its name (showSection in router.tsx). */
export function ProtocolEntry({ protocol, hidden }: { protocol: Protocol; hidden: boolean }) {
  const n = protocol.programs.length;
  const used = protocol.programs.filter((p) => p.relation === 'uses').length;
  const name = `${protocol.slug}-name`;
  const { note } = protocol;
  return (
    <li hidden={hidden}>
      <details id={protocol.slug} aria-labelledby={name} onToggle={onEntryToggle} className="group rounded-card border border-line bg-panel open:border-line-strong">
        <summary
          id={name}
          className="relative flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-0.5 rounded-card py-3 pl-11 pr-4 hover:bg-white/[0.02] sm:pr-5 [&::-webkit-details-marker]:hidden"
        >
          <ChevronRight className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle group-open:rotate-90 motion-safe:transition-transform" />
          <h3 className="font-medium text-fg">{protocol.name}</h3>{' '}
          <span className="w-full text-xs text-fg-muted sm:ml-auto sm:w-auto">
            {n === 1 ? t('atlasProgram') : t('atlasPrograms', { n })}
            {used > 0 && ` · ${used === 1 ? t('atlasByAnother') : t('atlasByOthers', { n: used })}`}
          </span>
        </summary>
        {note && (
          <div className="border-t border-line px-4 py-4 sm:px-5">
            <p className="flex max-w-3xl gap-2 text-sm leading-6 text-fg-muted">
              <Info className="mt-1 h-4 w-4 shrink-0 text-info" />
              <span className="min-w-0">{note.text}</span>
            </p>
            {note.program && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-6">
                <AddressChip value={note.program} href={solscan(note.program)} />
                <ScanLink program={{ id: note.program, label: short(note.program) }} entry={protocol.slug} />
              </div>
            )}
          </div>
        )}
        <p className="border-t border-line px-4 py-3 text-sm sm:px-5">
          <Link to={protocolPath(protocol.slug)} onClick={() => markPlace(`#${protocol.slug}`)} className={INLINE_LINK}>
            {t('protocolPage')}
            <span className="sr-only">: {protocol.name}</span> <span aria-hidden>→</span>
          </Link>
        </p>
        <FollowBlock protocol={protocol} />
        {controlBlocks(protocol).map((block) => (
          <Block key={block.programs[0].program.id} block={block} entry={protocol.slug} />
        ))}
      </details>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// 3. What changed, and 4. the post-quantum status

/** One change: the protocol it belongs to, then what is different. */
function ChangeRow({ change, onOpen }: { change: Change; onOpen: () => void }) {
  const side = (c: Control, authority: string | null) => {
    const address = c.group ?? c.controller_program ?? authority;
    return (
      <>
        {typeName(c)} {address && <AddressChip value={address} href={solscan(address)} />}
        {isMultisig(c) && `, ${approvalText(c)}`}
      </>
    );
  };
  const { program, protocol } = change;
  return (
    <li className="px-4 py-4 sm:grid sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-6 sm:px-5">
      <p className="text-sm font-medium leading-6 text-fg">
        {protocol ? (
          <Link to={`${PATHS.atlas}#${protocol.slug}`} onClick={onOpen} className="underline decoration-line-strong underline-offset-4 hover:text-canary">
            {protocol.name}
          </Link>
        ) : (
          program.label
        )}
      </p>
      <p className="mt-1 text-sm leading-6 text-fg-muted sm:mt-0">
        {change.kind === 'authority'
          ? rich('atlasChangeAuthority', { program: program.label, before: side(change.control, change.before), after: side(program.control, program.authority) })
          : [t('atlasChangeMultisig', { program: program.label }), ...changeLines(change)].join(' ')}
      </p>
    </li>
  );
}

/** The Atlas: programs that several protocols rely on, who can change them, and the keys behind them. Every figure comes
 *  from data/atlas.json. It shows facts and rates nothing, so no protocol gets a warning color. */
export function Atlas() {
  const [place, go] = usePlace();
  const [filter, setFilter] = useState('');
  const n = ATLAS.totals;
  const since = { since: SINCE };
  const slot = ATLAS.slot.toLocaleString('en-US');
  const shown = new Set(matchProtocols(filter));
  const undetermined = ATLAS.groups.filter((g) => g.before && g.signers_changed === null).length;
  const allEd25519 = n.signer_keys === n.signer_keys_ed25519;

  // A link to an entry must find it, so the filter is cleared before the page scrolls there.
  const clearFilter = () => flushSync(() => setFilter(''));

  // A fragment typed into the address bar, or reached through the history, opens its entry too.
  useEffect(() => {
    const onHashChange = () => {
      const { pathname, hash } = window.location;
      if (parseRoute(pathname) !== 'atlas' || !SLUGS.has(sectionId(hash) ?? '')) return;
      flushSync(() => setFilter(''));
      showSection(hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <Section
      id="atlas"
      eyebrow={t('atlasEyebrow')}
      title={t('atlasTitle')}
      sub={t('atlasSub', {
        protocols: n.protocols,
        programs: n.programs,
        readAt: t('atlasReadAt', { date: longDate(ATLAS.read_at), time: ATLAS.read_at.slice(11, 16) }),
        slot,
      })}
      aside={
        <div className="q-actions">
          <Link to={`${PATHS.atlas}#atlas-lookup`} className="q-action">
            {t('atlasLookupTitle')}
          </Link>
          <ProtocolSelect place={place} go={go} />
        </div>
      }
    >
      <ProtocolMap place={place} go={go} />

      <StatGrid className="mt-16 grid-cols-2 lg:grid-cols-4">
        <Stat label={t('censusStatProtocols')} value={of(n.protocols_using_another_teams_program, n.protocols)} foot={t('atlasFootAnother')} />
        <Stat label={t('censusStatPrograms')} value={of(n.programs_used_by_several_protocols, n.programs)} foot={t('atlasFootShared')} />
        <Stat label={t('atlasStatKeys')} value={of(n.signer_keys_on_several_groups, n.signer_keys)} foot={t('atlasFootKeys', { within: n.signer_keys_on_several_groups - n.signer_keys_across_protocols })} />
        <Stat label={t('censusStatPrograms')} value={of(n.programs_redeployed, COMPARED)} foot={t('atlasFootRedeployed', since)} />
      </StatGrid>
      <Callout tone="info" className="mt-6 max-w-3xl">
        {t('atlasContext')}
      </Callout>

      <Part id="atlas-shared" title={t('atlasSharedTitle')} sub={t('atlasSharedSub')}>
        <ul className="mt-6 space-y-6">
          {sharedPrograms().map((s) => (
            <li key={s.program.id}>
              <SharedCard shared={s} onOpen={clearFilter} />
            </li>
          ))}
        </ul>
      </Part>

      <Part id="atlas-lookup" title={t('atlasLookupTitle')} sub={t('atlasLookupSub', { protocols: n.protocols, ...since })}>
        <div className="mt-5 max-w-md">
          <label htmlFor="atlas-filter" className={FIELD_LABEL}>
            {t('atlasFilter')}
          </label>
          <input
            id="atlas-filter"
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={cn('mt-1.5', FIELD)}
          />
        </div>
        <p role="status" className="mt-3 text-xs leading-5 text-fg-subtle">
          {shown.size > 0
            ? t('atlasFilterCount', { n: shown.size, total: n.protocols })
            : rich('atlasFilterNone', {
                scan: (
                  <Link to={PATHS.home} className={INLINE_LINK}>
                    {t('navScan')}
                  </Link>
                ),
              })}
        </p>
        <FollowNote />
        <ul className="mt-3 space-y-2">
          {ATLAS.protocols.map((p) => (
            <ProtocolEntry key={p.slug} protocol={p} hidden={!shown.has(p)} />
          ))}
        </ul>
      </Part>

      <Part id="atlas-changes" title={t('atlasChangesTitle', since)}>
        <DotList
          className={cn('mt-4', PROSE)}
          items={[
            t('atlasChangesPrograms', { n: n.programs_redeployed, total: COMPARED }),
            t('atlasChangesAuthorities', { n: n.programs_with_a_new_authority }),
            t('atlasChangesSigners', { n: n.groups_with_changed_signers }),
            ...(undetermined > 0 ? [t('atlasChangesUnknown', { n: undetermined })] : []),
          ]}
        />
        <ul className="mt-5 divide-y divide-line/60 rounded-card border border-line bg-panel">
          {changes().map((c) => (
            <ChangeRow key={`${c.kind}-${c.program.id}`} change={c} onOpen={clearFilter} />
          ))}
        </ul>
        <p className="mt-5">
          <Link to={PATHS.weekly} className="q-link">
            {t('atlasWeekly')} <ArrowRight />
          </Link>
        </p>
        <ProgramHistory />
      </Part>

      <Part id="atlas-keys" title={t('atlasKeysTitle')}>
        <dl className="mt-5 divide-y divide-line/60 rounded-card border border-line bg-panel">
          <StatusRow label={t('atlasKeysRead')} value={String(n.signer_keys)}>
            {t('atlasKeysReadNote')}
          </StatusRow>
          <StatusRow label={t('atlasKeysEd')} value={of(n.signer_keys_ed25519, n.signer_keys)}>
            {t('atlasKeysEdNote')}
          </StatusRow>
          <StatusRow label={t('atlasKeysPq')} value={t(allEd25519 ? 'atlasKeysPqNone' : 'atlasKeysPqUnknown')}>
            {allEd25519 ? t('atlasKeysPqNoneNote') : t('atlasKeysPqUnknownNote', { n: n.signer_keys - n.signer_keys_ed25519 })}
          </StatusRow>
          <StatusRow label={t('atlasRegistry')} value={t('atlasRegistryStatus')}>
            {t('atlasRegistryNote', { date: longDate(CHECKED) })} <ExternalLink href={REGISTRY_URL}>{t('atlasRegistryLink')}</ExternalLink>
          </StatusRow>
        </dl>
        <p className={cn('mt-5', PROSE)}>{t('atlasRegistryVsProtection')}</p>
        <p className={cn('mt-3', PROSE)}>
          {rich('atlasKeysMore', {
            link: (
              <Link to={PATHS.qday} className={INLINE_LINK}>
                {t('qdayTitle')}
              </Link>
            ),
          })}
        </p>
      </Part>

      <Part id="atlas-limits" title={t('censusLimitsTitle')}>
        <DotList
          className={cn('mt-4', PROSE)}
          items={[
            t('atlasLimitSnapshot', { slot, membersSlot: ATLAS.members_slot.toLocaleString('en-US') }),
            t('atlasLimitCoverage', { protocols: n.protocols }),
            t('atlasLimitRelies'),
            t('atlasLimitState'),
            t('atlasLimitKeys'),
            t('atlasLimitInferred'),
            t('atlasLimitRedeployed'),
            rich('atlasRelated', { link: <ExternalLink href={SOLGOV_URL}>{new URL(SOLGOV_URL).host}</ExternalLink> }),
          ]}
        />
        {REPO_URL && (
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <ExternalLink href={`${REPO_URL}/blob/main/docs/atlas.md`}>{t('atlasMethodLink')}</ExternalLink>
            <ExternalLink href={`${REPO_URL}/blob/main/app/scripts/atlas.mjs`}>{t('atlasScriptLink')}</ExternalLink>
          </p>
        )}
      </Part>
    </Section>
  );
}
