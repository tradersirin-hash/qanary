// Prints the posts about the newest issue of Qanary Weekly, for X and for Telegram, from its data. It sends nothing.
// Run from app/:  node scripts/weekly-post.mjs
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import atlas from '../src/data/atlas.json' with { type: 'json' };
import history from '../src/data/history.json' with { type: 'json' };
import weekly from '../src/data/weekly.json' with { type: 'json' };

/** What X counts for any link, whatever its length. */
const X_LINK = 23;
export const X_LIMIT = 280;
export const xLength = (text) => text.replace(/\b(?:https:\/\/)?[a-z]+\.xyz\/\S+/g, 'x'.repeat(X_LINK)).length;

const day = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(iso));
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** How many protocols use a program that another team runs, for the changed program most of them rely on. */
function farthest(period) {
  const changed = [...period.redeployed, ...period.authorities].map((x) => x.program);
  const [top] = [...new Set(changed)]
    .map((id) => ({ label: atlas.programs.find((p) => p.id === id)?.label ?? id, users: atlas.protocols.filter((p) => p.programs.some((x) => x.id === id && x.relation === 'uses')).length }))
    .filter((x) => x.users > 1)
    .sort((a, b) => b.users - a.users);
  return top ?? null;
}

export function posts(issue, period) {
  const signers = period.multisigs.filter((m) => m.signers_changed).length;
  const top = farthest(period);
  const link = `qanary.xyz/weekly/${issue.slug}`;
  const facts = [
    `${period.redeployed.length} of ${count(period.programs_compared, 'program', 'programs')} redeployed`,
    count(period.authorities.length, 'new upgrade authority', 'new upgrade authorities'),
    `${count(signers, 'multisig', 'multisigs')} with other signers`,
  ];
  const range = `${day(period.from)} to ${day(period.to)}`;
  return {
    x: [`Qanary Weekly ${issue.number}: what changed on @solana DeFi, ${range}`, '', ...facts.map((f) => `· ${f}`), '', 'A change is not a problem by itself. Know who can make it.', '', link].join('\n'),
    telegram: [
      `Qanary Weekly ${issue.number} · Solana Security Monitor`,
      `${range}, ${period.protocols} protocols`,
      '',
      ...facts.map((f) => `• ${f}`),
      ...(top ? [`• The ${top.label}, used by ${top.users} of these protocols and run by another team, was among them`] : []),
      ...issue.news.slice(0, 2).map((n) => `• ${n.text}`),
      '',
      'A change is not a security problem by itself: teams redeploy programs and rotate signers as part of normal work.',
      '',
      `The full issue: https://${link}`,
    ].join('\n'),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [issue] = weekly.issues;
  const { x, telegram } = posts(issue, history.periods.find((p) => p.to === issue.period_to));
  console.log(`--- X (${xLength(x)} of ${X_LIMIT} characters)\n${x}\n\n--- Telegram\n${telegram}`);
}
