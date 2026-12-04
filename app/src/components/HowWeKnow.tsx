import { t, type Key } from '../copy';
import { REPO_URL } from '../lib/links';
import { ArrowUpRight } from './icons';
import { DotList } from './ui';

/** The evidence words a Scan result shows, each as the result spells it (docs/scan.md section 6). */
const WORDS: { word: string; body: Key }[] = [
  { word: t('evVerified'), body: 'knowVerified' },
  { word: t('evController', { level: t('evVerified') }), body: 'knowControllerVerified' },
  { word: t('evController', { level: t('evNotIdentified') }), body: 'knowNotIdentified' },
  { word: t('evNotRead'), body: 'knowNotRead' },
  { word: t('evInferred'), body: 'knowInferred' },
];

/** The section's id, so a link can open the How it works page at it (Readiness links `/how#how-we-know`). */
export const HOW_WE_KNOW = 'how-we-know';

/** "How we know": the evidence words, explained, on the How it works page. Its heading takes focus when a link opens it. */
export function HowWeKnow() {
  return (
    <section id={HOW_WE_KNOW} aria-labelledby="know-title" className="mt-16">
      <h2 id="know-title" tabIndex={-1} className="text-xl font-semibold tracking-tight focus:outline-hidden">
        {t('knowTitle')}
      </h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-fg-muted">{t('knowSub')}</p>
      <dl className="mt-6 grid gap-3 md:grid-cols-2">
        {WORDS.map((w) => (
          <div key={w.body} className="rounded-xl border border-line bg-panel/60 p-4">
            <dt className="font-mono text-sm text-fg">{w.word}</dt>
            <dd className="mt-1 text-sm leading-6 text-fg-muted">{t(w.body)}</dd>
          </div>
        ))}
      </dl>
      <DotList className="mt-6 max-w-2xl text-sm leading-6 text-fg-muted" items={[t('knowCensus'), t('knowNoPq')]} />
      {REPO_URL && (
        <p className="mt-5 text-sm">
          <a
            href={`${REPO_URL}/blob/main/docs/scan.md`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-canary hover:underline"
          >
            {t('knowDocLink')}
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
            <span className="sr-only"> {t('opensNewTab')}</span>
          </a>
        </p>
      )}
    </section>
  );
}
