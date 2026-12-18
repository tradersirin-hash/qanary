import { useState, type ReactNode } from 'react';
// The wallet and explorer frames show what the developer guide's own code writes, and the quick start is the guide's file:
// src/guide holds copies of docs/developers/examples, which guide.test.ts keeps equal, so the build needs no file outside app/.
import type { Atlas as GuideAtlas } from '../guide/atlas.ts';
import { describeProgram, explorerRows, walletNotice } from '../guide/describe.ts';
import QUICKSTART from '../guide/quickstart.ts.txt?raw';
import { badge, dataUrl, htmlCode, markdownCode, NARROW, summarize, type Design, type Summary, type Theme } from '../badge/badge';
import { t, type Key } from '../copy';
import { ATLAS, PROGRAMS } from '../data/atlas';
import { FOLLOW } from '../data/follow';
import { longDate } from '../lib/format';
import { followUrl, REPO_URL, watchUrl, WATCH_BOT } from '../lib/links';
import { Link, PATHS } from '../lib/router';
import { Check, Copy } from './icons';
import { BotLink } from './WatchButton';
import { cn, ExternalLink, NOTE, Part, PROSE, rich, Section } from './ui';

const GUIDE_ATLAS = ATLAS as unknown as GuideAtlas;
const ATLAS_URL = 'https://raw.githubusercontent.com/tradersirin-hash/qanary/main/app/src/data/atlas.json';
const GUIDE_URL = `${REPO_URL}/blob/main/docs/developers/README.md`;
const DAY = 86400000;
/** The size of the published file, which is the Atlas as JSON.stringify writes it with a one-space indent. */
const FILE_KB = Math.round(new TextEncoder().encode(`${JSON.stringify(ATLAS, null, 1)}\n`).length / 1000);

/** A copy button for one block of code. */
function CopyButton({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      // No Clipboard API (insecure origin, in-app webview) or permission denied: the code can still be selected.
      setState('failed');
    }
    setTimeout(() => setState('idle'), 1800);
  };
  return (
    <button type="button" onClick={() => void copy()} aria-label={t('devCopyLabel', { what })} className={cn('q-action q-action-small', state === 'copied' && 'q-action-primary')}>
      {state === 'copied' ? <Check /> : <Copy />}
      <span aria-live="polite">{t(state === 'copied' ? 'devCopied' : state === 'failed' ? 'devCopyFailed' : 'devCopy')}</span>
    </button>
  );
}

/** A titled block of code with its copy button. `wrap` breaks long lines (HTML, Markdown); code keeps its lines. */
function CodeBlock({ title, code, wrap = false }: { title: string; code: string; wrap?: boolean }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-line bg-ink-2">
      <div className="flex items-center justify-between gap-3 border-b border-line py-2 pl-4 pr-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-fg-subtle">{title}</span>
        <CopyButton text={code} what={title} />
      </div>
      <pre className={cn('overflow-x-auto p-4 font-mono text-xs leading-5 text-[#d6d7da]', wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre')}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Buttons that pick one of a few values: the site's segmented control. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; note?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="min-w-0">
      <p className="mb-1.5 text-xs font-medium text-fg-muted">{label}</p>
      <div className="q-tabs w-fit max-w-full flex-wrap">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
            {o.note && <span className="ml-1.5 text-[11px] text-fg-subtle">{o.note}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A page that a badge or a frame stands on: white like a light README, or GitHub's dark grey. */
function Surface({ dark, label, children }: { dark: boolean; label: string; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-3 rounded-xl border p-3 sm:p-5', dark ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#e1e4e8] bg-white')}>
      <span className={cn('font-mono text-[10px] uppercase tracking-[0.14em]', dark ? 'text-[#8b949e]' : 'text-[#57606a]')}>{label}</span>
      {children}
    </div>
  );
}

/** A caption on a Surface, in its colours. */
const SurfaceNote = ({ dark, children }: { dark: boolean; children: ReactNode }) => (
  <span className={cn('mt-1 text-[11px] leading-4', dark ? 'text-[#8b949e]' : 'text-[#57606a]')}>{children}</span>
);

const age = (days: number) => (days < 1 ? t('devToday') : days < 2 ? t('devDayAgo') : t('devDaysAgo', { n: days }));

/** What the chosen badge counts and leaves out, its inferred controllers and the age of its read. */
function Says({ s, now }: { s: Summary; now: Date }) {
  // Calendar days in UTC, the time zone of the date the badge shows.
  const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((utcDay(now) - utcDay(new Date(s.readAt))) / DAY);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const notes = [
    s.scope === 'own' && s.notCounted.length > 0 &&
      t('devCountsOwn', { protocol: s.name, programs: plural(s.programs, 'own program'), others: s.notCounted.join(', ') }),
    s.scope === 'uses' && t('devCountsUses', { protocol: s.name, programs: plural(s.programs, 'program'), them: s.programs === 1 ? 'it' : 'them' }),
    s.inferred > 0 && t('devInferredNote'),
    t('devRead', { date: longDate(s.readAt), days: age(days) }),
  ].filter((x): x is string => Boolean(x));
  return (
    <div className="q-panel min-w-0 p-5 lg:self-start">
      <h3 className="text-sm font-semibold text-fg">{t('devSays')}</h3>
      <p className="mt-2 text-sm leading-6 text-fg">{s.sentence}</p>
      <ul className={cn('mt-3 space-y-1.5', NOTE)}>
        {notes.map((n) => (
          <li key={n} className="flex gap-2.5">
            <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />
            <span className="min-w-0">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const THEME_LABEL: Record<Theme, Key> = { auto: 'devThemeAuto', light: 'devThemeLight', dark: 'devThemeDark' };

function BadgeBuilder() {
  const [slug, setSlug] = useState('sanctum');
  const [design, setDesign] = useState<Exclude<Design, 'compact'>>('shield');
  const [theme, setTheme] = useState<Theme>('auto');
  const now = new Date();
  const s = summarize(ATLAS, slug)!;
  // On each page the file the code would show there: with Auto, the light one on a light page and the dark one on a dark page.
  const shown = (dark: boolean): Theme => (theme === 'auto' ? (dark ? 'dark' : 'light') : theme);
  const image = (d: Design, dark: boolean) => (
    <a href={s.link} target="_blank" rel="noreferrer" aria-label={t('devPreviewLink', { protocol: s.name })} className="block w-fit max-w-full">
      <img src={dataUrl(badge(d, shown(dark), s, ATLAS))} alt={s.alt} className="block h-auto max-w-full" />
    </a>
  );
  // A shield, then the compact shield its HTML shows on a narrow screen.
  const preview = (dark: boolean) =>
    design === 'card' ? (
      image('card', dark)
    ) : (
      <>
        {image('shield', dark)}
        <SurfaceNote dark={dark}>{t('devNarrow', { width: NARROW })}</SurfaceNote>
        {image('compact', dark)}
      </>
    );
  return (
    <>
      <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="w-full min-w-0 sm:w-auto">
          <label htmlFor="dev-protocol" className="mb-1.5 block text-xs font-medium text-fg-muted">
            {t('devProtocol')}
          </label>
          <select id="dev-protocol" value={slug} onChange={(e) => setSlug(e.target.value)} className="q-select w-full max-w-full sm:w-auto sm:max-w-[290px]">
            {ATLAS.protocols.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <Choice
          label={t('devDesign')}
          value={design}
          onChange={setDesign}
          options={[
            { value: 'shield', label: t('devDesignShield'), note: t('devDesignShieldUse') },
            { value: 'card', label: t('devDesignCard'), note: t('devDesignCardUse') },
          ]}
        />
        <Choice label={t('devTheme')} value={theme} onChange={setTheme} options={(['auto', 'light', 'dark'] as const).map((x) => ({ value: x, label: t(THEME_LABEL[x]) }))} />
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2" aria-live="polite">
        <Surface dark={false} label={t('devOnLight')}>
          {preview(false)}
        </Surface>
        <Surface dark label={t('devOnDark')}>
          {preview(true)}
        </Surface>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Says s={s} now={now} />
        <div className="flex min-w-0 flex-col gap-3">
          <CodeBlock title={t('devHtml')} code={htmlCode(s, design, theme)} wrap />
          <CodeBlock title={t('devMarkdown')} code={markdownCode(s, design, theme)} wrap />
          <p className={NOTE}>
            {theme === 'auto' ? t('devHintAuto') : t('devHintFixed', { theme: t(THEME_LABEL[theme]).toLowerCase() })}
            {design === 'shield' && ` ${t('devHintNarrow', { width: NARROW })}`}
          </p>
        </div>
      </div>

      <ul className="mt-6 grid gap-4 md:grid-cols-3">
        {(
          [
            ['devRuleDatedTitle', 'devRuleDated'],
            ['devRuleLinksTitle', 'devRuleLinks'],
            ['devRuleFactsTitle', 'devRuleFacts'],
          ] as const
        ).map(([title, body]) => (
          <li key={title} className="q-panel p-5">
            <h3 className="text-sm font-semibold text-fg">{t(title)}</h3>
            <p className={cn('mt-2', NOTE)}>{t(body)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

const programsOf = (slug: string) => ATLAS.protocols.find((p) => p.slug === slug)?.programs.map((x) => PROGRAMS.get(x.id)!) ?? [];
/** One program of each kind the frames can show, by the name of who runs it: a Squads v4 multisig with a time lock and
 *  one without, a Squads v3 multisig, one key, a program inferred to control another, and a program nobody can upgrade. */
const EXAMPLES = (
  [
    ['Jupiter', programsOf('jupiter').find((p) => p.control.kind === 'squads_v4' && (p.control.time_lock_seconds ?? 0) > 0)],
    ['Orca', programsOf('orca').find((p) => p.control.kind === 'squads_v4')],
    ['SanctumSpl', PROGRAMS.get('SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY')],
    ['Save', programsOf('save').find((p) => p.control.kind === 'key')],
    ['Chainlink CCIP', programsOf('chainlink').find((p) => p.control.evidence === 'inferred')],
    ['Squads v4', ATLAS.programs.find((p) => p.control.kind === 'none' && /squads/i.test(p.label))],
  ] as const
).flatMap(([label, program]) => (program ? [{ label, program }] : []));
const BY_LABEL = [...ATLAS.programs].sort((a, b) => a.label.localeCompare(b.label));

function Integration() {
  const [id, setId] = useState(EXAMPLES[0].program.id);
  const program = PROGRAMS.get(id)!;
  const facts = describeProgram(GUIDE_ATLAS, id)!;
  const notice = walletNotice(GUIDE_ATLAS, [id]);
  const rows = explorerRows(GUIDE_ATLAS, id)!;
  const home = ATLAS.protocols.find((p) => p.programs.some((x) => x.id === id && x.relation === 'own'));
  const app = facts.runBy[0] ?? facts.usedBy[0];
  const upgradeable = program.control.kind !== 'none';
  const follow = WATCH_BOT && home && FOLLOW.protocols[home.slug] ? followUrl(WATCH_BOT, home.slug) : null;
  return (
    <>
      <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div role="group" aria-label={t('devIntExamples')} className="min-w-0">
          <p className="mb-1.5 text-xs font-medium text-fg-muted">{t('devIntExamples')}</p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map(({ label, program: p }) => (
              <button key={p.id} type="button" aria-pressed={id === p.id} onClick={() => setId(p.id)} className="q-action q-action-small">
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="w-full min-w-0 sm:w-auto">
          <label htmlFor="dev-program" className="mb-1.5 block text-xs font-medium text-fg-muted">
            {t('devIntAny')}
          </label>
          <select id="dev-program" value={id} onChange={(e) => setId(e.target.value)} className="q-select w-full max-w-full sm:w-auto sm:max-w-[290px]">
            {BY_LABEL.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" aria-live="polite">
        <section aria-labelledby="dev-wallet" className="min-w-0">
          <h3 id="dev-wallet" className="mb-2 text-xs font-medium text-fg-muted">
            {t('devIntWallet')}
          </h3>
          <div className="mx-auto w-full max-w-sm overflow-hidden rounded-[28px] border border-line-strong bg-[#0c0d10] p-2.5">
            <div className="flex justify-between px-3 py-1.5 text-[11px] text-fg-subtle">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-2 w-2 rounded-full bg-fg-subtle" />
                {t('devWalletName')}
              </span>
              <span>Solana</span>
            </div>
            <div className="rounded-[20px] bg-panel p-4">
              <p className="text-base font-semibold">{t('devWalletConfirm')}</p>
              <p className="mt-0.5 text-xs text-fg-subtle">{app ? t('devWalletFrom', { app }) : t('devWalletFromApp')}</p>
              <div className="mt-3 flex justify-between gap-3 border-t border-line pt-3 text-xs">
                <span className="text-fg-subtle">{t('devWalletProgram')}</span>
                <span className="min-w-0 text-right">{facts.label}</span>
              </div>
              <div role="note" aria-label={t('devWalletBlock')} className="mt-3 rounded-xl border border-canary/30 bg-canary/[0.05] p-3 text-xs leading-5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[13px] text-fg">{t('devWalletBlock')}</strong>
                  <span className="rounded bg-canary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Qanary</span>
                </div>
                <ul className="mt-2 space-y-1 text-fg-muted">
                  {/* The box's title asks who can change the program, so the first line gives the answer without asking again. */}
                  {notice.slice(1, -1).map((line) => (
                    <li key={line}>{line.trim().replace(/^Who can change it: /, '')}</li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-fg-subtle">{notice.at(-1)}</p>
                <a href={facts.link} target="_blank" rel="noreferrer" className="mt-2 inline-block font-medium text-canary hover:underline">
                  {t('devWalletMore')} ↗
                </a>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-sm font-semibold" aria-hidden>
                <span className="rounded-xl border border-line-strong py-2 text-center text-fg-muted">{t('devWalletCancel')}</span>
                <span className="rounded-xl bg-fg py-2 text-center text-ink">{t('devWalletOk')}</span>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="dev-explorer" className="min-w-0">
          <h3 id="dev-explorer" className="mb-2 text-xs font-medium text-fg-muted">
            {t('devIntExplorer')}
          </h3>
          <div className="overflow-hidden rounded-xl border border-line-strong bg-[#0c0d10]">
            <div className="flex items-center gap-1.5 border-b border-line px-3 py-2">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-line-strong" />
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-line-strong" />
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-line-strong" />
              <span className="ml-2 min-w-0 truncate rounded bg-panel px-2 py-0.5 font-mono text-[11px] text-fg-subtle">explorer.example/program/{id}</span>
            </div>
            <div className="p-4">
              <p className="text-[11px] text-fg-subtle">{t('devExplorerPrograms')}</p>
              <p className="mt-0.5 text-lg font-semibold tracking-tight">{facts.label}</p>
              <p className="break-all font-mono text-[11px] text-fg-subtle">{id}</p>
              <div className="mt-3 flex gap-4 border-b border-line text-xs text-fg-subtle" aria-hidden>
                <span className="pb-2">{t('devExplorerTabTx')}</span>
                <span className="pb-2">{t('devExplorerTabAccounts')}</span>
                <span className="border-b-2 border-canary pb-2 text-fg">{t('devExplorerTabControl')}</span>
              </div>
              <div className="mt-3 rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">{t('devExplorerTabControl')}</strong>
                  <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-fg-subtle">{t('devExplorerData')}</span>
                </div>
                <dl className="mt-2 divide-y divide-line text-xs leading-5">
                  {rows.map(([label, value]) => (
                    <div key={label} className="grid gap-0.5 py-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-3">
                      <dt className="text-fg-subtle">{label}</dt>
                      <dd className={cn('min-w-0 text-fg-muted wrap-anywhere', /^[1-9A-HJ-NP-Za-km-z]{32,44}$|^https:/.test(value) && 'font-mono text-[11px]')}>{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a href={facts.link} target="_blank" rel="noreferrer" className="q-action q-action-small q-action-primary">
                    {t('devExplorerOpen')} ↗
                  </a>
                  {WATCH_BOT && upgradeable && <BotLink href={watchUrl(WATCH_BOT, id)} label={t('devExplorerWatch')} small />}
                  {follow && home && <BotLink href={follow} label={t('devExplorerFollow', { protocol: home.name })} small />}
                </div>
                <p className={cn('mt-2', NOTE)}>
                  {upgradeable
                    ? [t('devExplorerScope'), follow && home ? t('devExplorerScopeFollow', { protocol: home.name }) : '', t('devExplorerBeta')].filter(Boolean).join(' ')
                    : t('devExplorerNone')}
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

const code = (s: string) => <code className="rounded bg-white/[0.05] px-1 py-0.5 font-mono text-[12px] text-fg">{s}</code>;

function Docs() {
  const file: [Key, ReactNode][] = [
    ['devFileUrl', <span className="break-all font-mono text-[12px]">{ATLAS_URL}</span>],
    ['devFileFormat', t('devFileFormatValue', { kb: FILE_KB })],
    ['devFileCache', t('devFileCacheValue')],
    ['devFileCors', t('devFileCorsValue')],
    ['devFileRead', t('devFileReadValue', { date: longDate(ATLAS.read_at), slot: ATLAS.slot.toLocaleString('en-US') })],
  ];
  const fields: [Key, Record<string, ReactNode>][] = [
    ['devFieldProtocols', { field: code('protocols[]'), own: code('own'), uses: code('uses') }],
    ['devFieldPrograms', { field: code('programs[]'), control: code('control') }],
    ['devFieldKind', { field: code('control.kind') }],
    ['devFieldLock', { field: code('time_lock_seconds') }],
    ['devFieldEvidence', { field: code('evidence') }],
    ['devFieldRead', { field: code('read_at'), slot: code('slot') }],
  ];
  const show: Key[] = ['devShow1', 'devShow2', 'devShow3', 'devShow4', 'devShow5', 'devShow6'];
  const vars = { protocols: ATLAS.totals.protocols, programs: ATLAS.totals.programs, date: longDate(ATLAS.read_at) };
  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <div className="min-w-0 lg:col-span-2">
        <h3 className="text-base font-semibold">{t('devQuickTitle')}</h3>
        <p className={cn('mt-1 mb-3', PROSE)}>{t('devQuickSub')}</p>
        <CodeBlock title="quickstart.ts" code={QUICKSTART.replace(/\r\n/g, '\n').trimEnd()} />
      </div>
      <div className="q-panel min-w-0 p-5">
        <h3 className="text-base font-semibold">{t('devFileTitle')}</h3>
        <dl className="mt-3 divide-y divide-line text-sm leading-6">
          {file.map(([label, value]) => (
            <div key={label} className="grid gap-0.5 py-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3">
              <dt className="text-fg-subtle">{t(label)}</dt>
              <dd className="min-w-0 text-fg-muted">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="q-panel min-w-0 p-5">
        <h3 className="text-base font-semibold">{t('devFieldsTitle')}</h3>
        <ul className="mt-3 space-y-2 text-sm leading-6 text-fg-muted">
          {fields.map(([key, parts]) => (
            <li key={key}>{rich(key, parts)}</li>
          ))}
        </ul>
      </div>
      <div className="q-panel min-w-0 p-5">
        <h3 className="text-base font-semibold">{t('devShowTitle')}</h3>
        <ul className="mt-3 space-y-2 text-sm leading-6 text-fg-muted">
          {show.map((key) => (
            <li key={key} className="flex gap-2.5">
              <span aria-hidden className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-fg-subtle" />
              <span className="min-w-0">{t(key, vars)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {(
          [
            ['devVerifyTitle', 'devVerify'],
            ['devLimitsTitle', 'devLimits'],
            ['devLicenseTitle', 'devLicense'],
          ] as const
        ).map(([title, body]) => (
          <div key={title} className="q-panel min-w-0 p-5">
            <h3 className="text-base font-semibold">{t(title)}</h3>
            <p className="mt-2 text-sm leading-6 text-fg-muted">{t(body, vars)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

const JUMPS: [string, Key][] = [
  ['developers-badge', 'devBadgeTitle'],
  ['developers-integration', 'devIntTitle'],
  ['developers-docs', 'devDocsTitle'],
];

/** For a team that wants to use the Atlas: the badge, the Atlas in a wallet or an explorer, and the documentation. */
export function Developers() {
  return (
    <Section
      id="developers"
      eyebrow={t('devEyebrow')}
      title={t('devTitle')}
      sub={t('devSub', { programs: ATLAS.totals.programs, protocols: ATLAS.totals.protocols, date: longDate(ATLAS.read_at) })}
      aside={
        <div className="q-actions">
          <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="q-action q-action-primary">
            {t('devGuide')} ↗
          </a>
          <a href={ATLAS_URL} target="_blank" rel="noreferrer" className="q-action font-mono">
            {t('devFileLink')} ↗
          </a>
        </div>
      }
    >
      <nav aria-label={t('devJumpLabel')} className="flex flex-wrap gap-2">
        {JUMPS.map(([id, label]) => (
          <Link key={id} to={`${PATHS.developers}#${id}`} className="q-action q-action-small">
            {t(label)}
          </Link>
        ))}
      </nav>

      <Part id="developers-badge" title={t('devBadgeTitle')} sub={t('devBadgeSub')} className="mt-12">
        <BadgeBuilder />
      </Part>

      <Part id="developers-integration" title={t('devIntTitle')} sub={t('devIntSub')}>
        <Integration />
      </Part>

      <Part id="developers-docs" title={t('devDocsTitle')} sub={t('devDocsSub')}>
        <Docs />
        <p className={cn('mt-6', PROSE)}>
          <ExternalLink href={GUIDE_URL}>{t('devGuide')}</ExternalLink>
        </p>
      </Part>
    </Section>
  );
}
