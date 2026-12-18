// Qanary Badge: an SVG a project can put on its site or in its README. It says who can upgrade the protocol's programs,
// as the Atlas read them, with the date of that read, and links to the protocol's page on qanary.xyz. It states a fact and
// its date: it never says verified, safe, secure or certified, and it rates nothing.
// Two designs: the shield, 20 px high, for a README, and the card, 320 px wide, for a web page. Each comes in a light, a
// dark and an automatic theme. vite.config.ts writes every badge to /badge/ at each build, and the Developers page draws
// the same ones in the browser. No React and no import.meta.env here: vite.config.ts loads this file in Node.
import type { Atlas, Control, ControlKind, Program } from '../data/atlas.ts';
import { durationText, longDate } from '../lib/format.ts';
import { SITE_URL } from '../lib/links.ts';
import WIDTHS from './verdana-widths.json' with { type: 'json' };

/** 'shield': one line, 20 px high, for a README. 'compact': the shield's words on two lines, which the HTML of a shield
 *  shows on a narrow screen. 'card': a fixed width and as many lines as it takes, for a web page. */
export type Design = 'shield' | 'compact' | 'card';
export type Theme = 'auto' | 'light' | 'dark';
export const DESIGNS: readonly Design[] = ['shield', 'compact', 'card'];
export const THEMES: readonly Theme[] = ['auto', 'light', 'dark'];
export const CARD_WIDTH = 320;
/** The HTML of a shield asks for the compact one up to this screen width. A browser follows the query on a web page, and
 *  so does a README on github.com, at phone widths too (tried on 18 December 2026); the GitHub mobile app is not tried
 *  yet. The widest shield fits a README above it. */
export const NARROW = 480;
/** The file name a protocol's badge takes when the Atlas does not list it. */
export const MISSING = '_missing';

/** Words a badge never uses: it says who can upgrade a program, not what anyone thinks of it. */
export const FORBIDDEN =
  /\b(verif\w*|safe\w*|secur\w*|certif\w*|audit\w*|approved|trust\w*|guarant\w*|scor\w*|rating|rated|risk\w*|passed|protected|official|endorse\w*)\b/i;

const FONT = 'Verdana,Geneva,DejaVu Sans,sans-serif';
/** The Qanary mark (public/qanary.svg), drawn in a 64 x 64 box. */
const MARK = '<path d="M46.5 48.5A24 24 0 1 1 53.5 36.5L46 29.5A16 16 0 1 0 37 45.5Z"/><path d="M41 42.5L61 49L45.5 34.5A16 16 0 0 1 41 42.5Z"/><circle cx="35" cy="22.5" r="3"/>';

const TABLE = WIDTHS as Record<'Normal' | 'Bold', Record<string, number>>;

/** Width in pixels of `text` in Verdana at `size`: the advance widths of Windows' Verdana and Verdana Bold. Each text
 *  element carries it as its textLength, so a reader without Verdana sees the same layout in its fallback font. */
export function textWidth(text: string, size: number, bold = false): number {
  const table = TABLE[bold ? 'Bold' : 'Normal'];
  let em = 0;
  // A no-break space keeps a name on one line of the card; it is as wide as a space.
  for (const ch of text) em += table[ch === '\u00a0' ? ' ' : ch] ?? table['?'];
  return Math.round(em * size * 10) / 10;
}

/** The characters the width table measures; a badge uses no other (badge.test.ts). */
export const MEASURED: ReadonlySet<string> = new Set(Object.keys(TABLE.Normal));

const r1 = (n: number) => Math.round(n * 10) / 10;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shortDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Keeps a name or a phrase on one line of the card. */
const nb = (s: string) => s.replace(/ /g, '\u00a0');
const list = (items: string[]) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const MULTISIG: Partial<Record<ControlKind, string>> = { squads_v4: 'Squads v4 multisig', squads_v3: 'Squads v3 multisig', coral: 'Coral multisig' };
const isMultisig = (c: Control) => c.kind in MULTISIG;
/** One controller per signer: a multisig or a DAO by its account, a program by its id, a key by its address. */
const controllerOf = (p: Program) =>
  p.control.group ?? (p.control.kind === 'program' ? `program:${p.control.controller_program}` : p.control.kind === 'key' ? `key:${p.authority}` : 'none');
/** A program another team runs, by its name: "SanctumSpl stake pool program" is "SanctumSpl stake pool". */
const nameOf = (p: Program) => p.label.replace(/,.*$/, '').replace(/\s*\([^)]*\)/g, '').replace(/ program$/, '');
/** The same, shorter, for the shield: "SanctumSpl". */
const shortNameOf = (p: Program) => nameOf(p).replace(/ stake pool$/, '');
/** Controllers of one kind, counted: "Squads v4 multisig", "2 keys". */
const KIND_NAME: Record<Exclude<ControlKind, 'none'>, [string, string]> = {
  squads_v4: ['Squads v4 multisig', 'Squads v4 multisigs'],
  squads_v3: ['Squads v3 multisig', 'Squads v3 multisigs'],
  coral: ['Coral multisig', 'Coral multisigs'],
  governance: ['DAO', 'DAOs'],
  program: ['controlling program', 'controlling programs'],
  key: ['key', 'keys'],
};

/** The time lock of one controller, as qanary.xyz states it. Null: the kind has none to wait after (a key). */
function lockOf(c: Control): string | null {
  if (c.kind === 'squads_v4') return c.time_lock_seconds === null ? 'time lock not determined' : c.time_lock_seconds > 0 ? `${durationText(c.time_lock_seconds)} time lock` : 'no time lock';
  if (c.kind === 'squads_v3' || c.kind === 'coral') return 'no time lock';
  if (c.kind === 'governance' || c.kind === 'program') return 'time lock not determined';
  return null;
}

/** What a protocol's badge says. */
export type Summary = {
  slug: string;
  name: string;
  /** 'own': the protocol's own programs. 'uses': it runs none (a liquid staking token on another team's stake pool program,
   *  a vault curator), so the badge counts the programs it relies on, and names them. */
  scope: 'own' | 'uses';
  /** How many programs the badge counts. */
  programs: number;
  /** Scope 'uses' with one program: its name ("SanctumSpl stake pool"), and the shield's shorter one ("SanctumSpl"). */
  via: string | null;
  viaShort: string | null;
  /** Scope 'own': the programs of other teams the protocol relies on too, which the badge does not count. */
  notCounted: string[];
  /** Who can upgrade: "6 of 11", "one key", "4 multisigs", "3 controllers", "not upgradeable". */
  value: string;
  /** How many controllers can upgrade the counted programs, and how many of them were inferred from past transactions
   *  rather than read from an account. */
  controllers: number;
  inferred: number;
  /** One controller: its kind ("Squads v3 multisig") and time lock. Several: their kinds, counted, and the range of their
   *  time locks when every one is known. */
  kind: string | null;
  lock: string | null;
  kinds: string | null;
  lockRange: string | null;
  /** Counted programs that nobody can upgrade, beside the ones a controller can. */
  fixed: number;
  readAt: string;
  /** "17 Dec 2026". Every design writes it after "as of": a badge stays true until the next read, whenever that is. */
  date: string;
  link: string;
  /** One whole sentence with the date and every number: the SVG's title, which updates with the file. */
  sentence: string;
  /** For the code a project copies: no date and no number, so it stays true when the badge changes. */
  alt: string;
};

export function summarize(atlas: Atlas, slug: string): Summary | null {
  const protocol = atlas.protocols.find((p) => p.slug === slug);
  if (!protocol) return null;
  const byId = new Map(atlas.programs.map((p) => [p.id, p]));
  const own = protocol.programs.filter((x) => x.relation === 'own').map((x) => byId.get(x.id)!);
  const used = protocol.programs.filter((x) => x.relation !== 'own').map((x) => byId.get(x.id)!);
  const scope = own.length ? 'own' : 'uses';
  const programs = own.length ? own : used;
  const n = programs.length;
  const upgradeable = programs.filter((p) => p.control.kind !== 'none');
  const fixed = n - upgradeable.length;
  // One entry per controller: the first program it controls stands for it.
  const byController = new Map<string, Program>();
  for (const p of upgradeable) if (!byController.has(controllerOf(p))) byController.set(controllerOf(p), p);
  const controls = [...byController.values()].map((p) => p.control);
  const m = controls.length;
  const inferred = controls.filter((c) => c.evidence === 'inferred').length;
  const via = scope === 'uses' && n === 1 ? nameOf(programs[0]) : null;
  const viaShort = scope === 'uses' && n === 1 ? shortNameOf(programs[0]) : null;
  const notCounted = scope === 'own' ? used.map(nameOf) : [];
  const them = n === 1 ? 'it' : 'them';
  const whose = scope === 'own' ? `${protocol.name}'s ${plural(n, notCounted.length ? 'own program' : 'program')}` : via ? `the ${via} program, which ${protocol.name} relies on` : `the ${plural(n, 'program')} ${protocol.name} relies on`;

  let value: string;
  let detail: string;
  let kind: string | null = null;
  let lock: string | null = null;
  let kinds: string | null = null;
  let lockRange: string | null = null;
  if (m === 0) {
    value = 'not upgradeable';
    detail = `no key can upgrade ${them}`;
  } else if (m === 1) {
    const c = controls[0];
    lock = lockOf(c);
    if (isMultisig(c) && c.threshold !== null && c.voters !== null) {
      kind = MULTISIG[c.kind]!;
      value = `${c.threshold} of ${c.voters}`;
      detail = `an upgrade needs ${c.threshold} of the ${c.voters} voting members of one ${kind}`;
    } else if (isMultisig(c)) {
      kind = MULTISIG[c.kind]!;
      value = 'one multisig';
      detail = `one ${kind} can upgrade ${them}; the approvals it needs were not determined`;
    } else if (c.kind === 'governance') {
      kind = 'DAO (SPL Governance)';
      value = 'DAO vote';
      detail = `a DAO proposal (SPL Governance) must pass to upgrade ${them}`;
    } else if (c.kind === 'program') {
      kind = 'controlling program';
      value = 'another program';
      detail = `another program signs for upgrades${inferred ? ' (inferred from past transactions, not confirmed)' : ''}`;
    } else {
      kind = 'Ed25519 key';
      value = 'one key';
      detail = `one key can upgrade ${them} on its own`;
    }
    if (fixed) detail += `; ${plural(fixed, 'other program')} cannot be upgraded`;
  } else {
    const count = new Map<Exclude<ControlKind, 'none'>, number>();
    for (const c of controls) count.set(c.kind as Exclude<ControlKind, 'none'>, (count.get(c.kind as Exclude<ControlKind, 'none'>) ?? 0) + 1);
    kinds = [...count].map(([k, x]) => (x === 1 ? KIND_NAME[k][0] : `${x} ${KIND_NAME[k][1]}`)).join(', ');
    // Squads v3 and Coral cannot hold a time lock, so theirs is 0; the range is given only when every one is known.
    const locks = controls.map((c) => (c.kind === 'squads_v4' ? c.time_lock_seconds : c.kind === 'squads_v3' || c.kind === 'coral' ? 0 : null));
    if (locks.every((x) => x !== null)) {
      const lo = Math.min(...(locks as number[]));
      const hi = Math.max(...(locks as number[]));
      const say = (x: number) => (x === 0 ? 'none' : durationText(x));
      lockRange = lo === hi ? (lo === 0 ? 'no time locks' : `${durationText(lo)} time lock on each`) : `time locks from ${say(lo)} to ${say(hi)}`;
    }
    const all = controls.every(isMultisig) ? 'multisigs' : 'controllers';
    value = `${m} ${all}`;
    const [only] = count.keys();
    detail = count.size === 1 ? `${m} different ${KIND_NAME[only][1]} can upgrade ${them}` : `${m} different ${all} can upgrade ${them} (${kinds})`;
    if (fixed) detail += `, and ${plural(fixed, 'program')} cannot be upgraded`;
    if (inferred) detail += `; ${inferred === m ? `every one of them was` : `${inferred} of them ${inferred === 1 ? 'was' : 'were'}`} inferred from past transactions, not confirmed`;
  }

  const tail = [m === 1 && lock ? lock : null, notCounted.length ? `${protocol.name} also relies on ${list(notCounted)}, which this badge does not count` : null].filter(Boolean);
  const s: Summary = {
    slug,
    name: protocol.name,
    scope,
    programs: n,
    via,
    viaShort,
    notCounted,
    value,
    controllers: m,
    inferred,
    kind,
    lock,
    kinds,
    lockRange,
    fixed,
    readAt: atlas.read_at,
    date: shortDate(atlas.read_at),
    link: `${SITE_URL}/protocol/${slug}`,
    sentence: `Qanary Atlas, read ${longDate(atlas.read_at)}: ${whose}: ${detail}${tail.length ? `; ${tail.join('; ')}` : ''}.`,
    alt: altOf(protocol.name),
  };
  return s;
}

/** The alternative text of the code a project copies: true for as long as the badge stands, whatever it says. */
export const altOf = (name: string) => `Qanary Atlas badge for ${name}: who can upgrade the programs it runs on, and the date of the read`;

// --- What each design writes -------------------------------------------------------------------------------------

/** The words of one badge: the shield's middle part, the card's bold lines and its muted paragraphs, and the date. */
type Face = { sentence: string; fact: string; head: string; sub: string[]; date: string };

/** "another program, inferred", "3 controllers, 1 inferred": an inferred controller is said wherever the value is. */
function valueText(s: Summary): string {
  if (!s.inferred) return s.value;
  if (s.controllers === 1) return `${s.value === 'another program' ? 'a program' : s.value}, inferred`;
  return s.inferred === s.controllers ? `${s.value}, inferred` : `${s.value}, ${s.inferred} inferred`;
}

function faceOf(s: Summary): Face {
  const value = valueText(s);
  const fact = s.scope === 'own' ? `Upgrade authority · ${value}` : s.viaShort ? `Relies on ${s.viaShort} · ${value}` : `Relies on ${plural(s.programs, 'program')} · ${value}`;
  const name = nb(s.name);
  // With programs of other teams beside its own, the card says which ones it counts.
  const first =
    s.scope === 'own'
      ? [name, plural(s.programs, s.notCounted.length ? 'own program' : 'program')]
      : [`${name} relies on ${s.via ? nb(s.via) : plural(s.programs, 'program')}`];
  const facts = [...first, s.kind, s.kinds, s.lock, s.lockRange, s.fixed ? `${s.fixed} not upgradeable` : null].filter((x): x is string => Boolean(x));
  const sub = [facts.join(' · ')];
  if (s.inferred) {
    const which = s.controllers === 1 ? null : s.inferred < s.controllers ? `${s.inferred} of ${s.controllers} controllers` : s.controllers === 2 ? 'Both controllers' : `All ${s.controllers} controllers`;
    sub.push(which ? `${which} inferred, not\u00a0confirmed` : 'Inferred from past transactions, not\u00a0confirmed');
  }
  if (s.notCounted.length) sub.push(`Not counted: ${list(s.notCounted.map(nb))}, ${nb(`which ${s.name} relies on`)}`);
  return { sentence: s.sentence, fact, head: `Upgrade authority: ${value}`, sub, date: s.date };
}

/** The badge at the address of a protocol the Atlas no longer lists: a plain line and the date, never a broken image. */
function missingFace(atlas: Atlas): Face {
  return {
    sentence: `Qanary Atlas, read ${longDate(atlas.read_at)}: this protocol is not in the current Atlas.`,
    fact: 'Not in the current Atlas',
    head: 'Not in the current Atlas',
    sub: ['qanary.xyz/atlas lists the protocols it covers'],
    date: shortDate(atlas.read_at),
  };
}

// --- Drawing -----------------------------------------------------------------------------------------------------

/** Colours by design and theme. The canary yellow is Qanary's mark and nothing else: no colour means good or bad. */
const PALETTE = {
  // The compact shield has the shield's colours.
  shield: {
    light: { brand: '#0b0d10', brandText: '#ffffff', mark: '#ffda43', value: '#eef0f2', valueText: '#0b0d10', date: '#ffffff', dateText: '#55585f', edge: '#c9ccd2' },
    dark: { brand: '#ffda43', brandText: '#0b0d10', mark: '#0b0d10', value: '#24262c', valueText: '#f6f6f5', date: '#16171b', dateText: '#aeb0b7', edge: '#3d3f47' },
  },
  card: {
    light: { bg: '#ffffff', edge: '#d5d8dd', accent: '#ffda43', eyebrow: '#6b5600', text: '#0b0d10', muted: '#5d6069', mark: '#0b0d10' },
    dark: { bg: '#131418', edge: '#2c2e34', accent: '#ffda43', eyebrow: '#ffda43', text: '#f6f6f5', muted: '#a3a5ad', mark: '#ffda43' },
  },
} as const;

/** Paints by role. A light or dark badge carries its colours as attributes; the automatic one names classes and carries
 *  both sets in a <style>, the dark one under prefers-color-scheme. */
function painter(design: Design, theme: Theme) {
  const { light, dark } = PALETTE[design === 'card' ? 'card' : 'shield'];
  if (theme === 'auto') {
    const rules = (p: Record<string, string>) => Object.entries(p).map(([k, v]) => `.${k}{fill:${v}}.${k}-line{stroke:${v}}`).join('');
    return {
      fill: (role: string) => `class="${role}"`,
      stroke: (role: string) => `fill="none" class="${role}-line"`,
      style: `<style>${rules(light)}@media (prefers-color-scheme:dark){${rules(dark)}}</style>`,
    };
  }
  const p: Record<string, string> = theme === 'dark' ? dark : light;
  return { fill: (role: string) => `fill="${p[role]}"`, stroke: (role: string) => `fill="none" stroke="${p[role]}"`, style: '' };
}
type Paint = ReturnType<typeof painter>;

function text(paint: Paint, x: number, y: number, s: string, size: number, role: string, { bold = false, end = false, spacing = 0 } = {}) {
  const length = r1(textWidth(s, size, bold) + spacing * ([...s].length - 1));
  return `<text x="${r1(x)}" y="${y}" ${paint.fill(role)} font-size="${size}"${bold ? ' font-weight="700"' : ''}${end ? ' text-anchor="end"' : ''} textLength="${length}">${esc(s.replace(/\u00a0/g, ' '))}</text>`;
}

const svg = (w: number, h: number, face: Face, paint: Paint, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(face.sentence)}"><title>${esc(face.sentence)}</title>${paint.style}<g font-family="${FONT}">${body}</g></svg>\n`;

const asOf = (face: Face) => `as of ${face.date}`;
/** The width of the shield's first part: the Qanary mark and name. */
const BRAND = r1(5 + 13 + 4 + textWidth('Qanary', 11, true) + 6);

/** The shield: 20 px high, in three parts: the Qanary mark and name, the fact, and the date of the read. */
function drawShield(face: Face, theme: Theme): string {
  const paint = painter('shield', theme);
  const h = 20;
  const date = asOf(face);
  const w1 = BRAND;
  const w2 = r1(7 + textWidth(face.fact, 11) + 7);
  const w3 = r1(7 + textWidth(date, 11) + 7);
  const w = Math.ceil(w1 + w2 + w3);
  const x3 = r1(w1 + w2);
  const body = [
    `<clipPath id="q"><rect width="${w}" height="${h}" rx="3"/></clipPath>`,
    `<g clip-path="url(#q)"><rect width="${w1}" height="${h}" ${paint.fill('brand')}/><rect x="${w1}" width="${w2}" height="${h}" ${paint.fill('value')}/><rect x="${x3}" width="${r1(w - x3)}" height="${h}" ${paint.fill('date')}/></g>`,
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="2.5" ${paint.stroke('edge')}/>`,
    `<g ${paint.fill('mark')} transform="translate(5 3.5) scale(0.203)">${MARK}</g>`,
    text(paint, 22, 14, 'Qanary', 11, 'brandText', { bold: true }),
    text(paint, w1 + 7, 14, face.fact, 11, 'valueText'),
    text(paint, x3 + 7, 14, date, 11, 'dateText'),
  ].join('');
  return svg(w, h, face, paint, body);
}

/** The compact shield: the shield's words on two lines of 18 px, the mark, the name and the date above the fact. Its
 *  width is that of the longer line, so it fits a phone where the one-line shield would shrink. */
function drawCompact(face: Face, theme: Theme): string {
  const paint = painter('compact', theme);
  const row = 18;
  const h = row * 2;
  const date = asOf(face);
  const w1 = BRAND;
  const w = Math.ceil(Math.max(w1 + 7 + textWidth(date, 11) + 7, 7 + textWidth(face.fact, 11) + 7));
  const body = [
    `<clipPath id="q"><rect width="${w}" height="${h}" rx="3"/></clipPath>`,
    `<g clip-path="url(#q)"><rect width="${w1}" height="${row}" ${paint.fill('brand')}/><rect x="${w1}" width="${r1(w - w1)}" height="${row}" ${paint.fill('date')}/><rect y="${row}" width="${w}" height="${row}" ${paint.fill('value')}/></g>`,
    `<path d="M0 ${row}.5H${w}" ${paint.stroke('edge')}/>`,
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="2.5" ${paint.stroke('edge')}/>`,
    `<g ${paint.fill('mark')} transform="translate(5 2.5) scale(0.203)">${MARK}</g>`,
    text(paint, 22, 13, 'Qanary', 11, 'brandText', { bold: true }),
    text(paint, w1 + 7, 13, date, 11, 'dateText'),
    text(paint, 7, row + 13, face.fact, 11, 'valueText'),
  ].join('');
  return svg(w, h, face, paint, body);
}

/** Splits `s` into lines no wider than `max`: between the parts of a " · " list where it can, else between words. */
export function wrap(s: string, max: number, size: number, bold = false): string[] {
  const fits = (x: string) => textWidth(x, size, bold) <= max;
  const lines: string[] = [];
  let line = '';
  for (const part of s.split(' · ')) {
    const next = line ? `${line} · ${part}` : part;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const word of part.split(' ')) {
      const longer = line ? `${line} ${word}` : word;
      if (fits(longer) || !line) line = longer;
      else {
        lines.push(line);
        line = word;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

const CARD_LEFT = 18;
const CARD_RIGHT = 16;
/** The width the card's text may take. */
export const CARD_TEXT = CARD_WIDTH - CARD_LEFT - CARD_RIGHT;

/** The card: 320 px wide whatever it says, for a web page. The Qanary mark and the date of the read, the fact in bold,
 *  then the programs, the kind of controller and the time lock, on as many lines as they take. */
function drawCard(face: Face, theme: Theme): string {
  const paint = painter('card', theme);
  const w = CARD_WIDTH;
  const eyebrow = 'QANARY ATLAS';
  const date = `As of ${face.date}`;
  // The bold line breaks after "Upgrade authority:" when the value does not fit beside it.
  const head = textWidth(face.head, 13, true) <= CARD_TEXT ? [face.head] : face.head.split(/(?<=:) /).flatMap((x) => wrap(x, CARD_TEXT, 13, true));
  const sub = face.sub.map((p) => wrap(p, CARD_TEXT, 11));
  const rows: string[] = [];
  let y = 44;
  for (const line of head) {
    rows.push(text(paint, CARD_LEFT, y, line, 13, 'text', { bold: true }));
    y += 17;
  }
  y += 2;
  sub.forEach((lines, i) => {
    if (i) y += 4;
    for (const line of lines) {
      rows.push(text(paint, CARD_LEFT, y, line, 11, 'muted'));
      y += 15;
    }
  });
  const h = y - 15 + 13;
  const body = [
    `<clipPath id="q"><rect width="${w}" height="${h}" rx="10"/></clipPath>`,
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="9.5" ${paint.fill('bg')}/>`,
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="9.5" ${paint.stroke('edge')}/>`,
    `<rect width="4" height="${h}" ${paint.fill('accent')} clip-path="url(#q)"/>`,
    `<g ${paint.fill('mark')} transform="translate(${CARD_LEFT} 11) scale(0.219)">${MARK}</g>`,
    text(paint, CARD_LEFT + 20, 21.5, eyebrow, 10, 'eyebrow', { bold: true, spacing: 0.9 }),
    text(paint, w - CARD_RIGHT, 21.5, date, 10, 'muted', { end: true }),
    ...rows,
  ].join('');
  return svg(w, h, face, paint, body);
}

/** A protocol's badge; the neutral one when `s` is null, for a protocol the Atlas does not list. */
export function badge(design: Design, theme: Theme, s: Summary | null, atlas: Atlas): string {
  const face = s ? faceOf(s) : missingFace(atlas);
  return design === 'shield' ? drawShield(face, theme) : design === 'compact' ? drawCompact(face, theme) : drawCard(face, theme);
}

/** Every word a badge shows, for the wording checks. */
export function badgeWords(s: Summary | null, atlas: Atlas): string[] {
  const face = s ? faceOf(s) : missingFace(atlas);
  return [face.sentence, face.fact, face.head, ...face.sub, face.date].map((x) => x.replace(/\u00a0/g, ' '));
}

// --- Files and code ----------------------------------------------------------------------------------------------

/** "badge/shield/sanctum.svg", "badge/card/sanctum-dark.svg". */
export const badgeFile = (design: Design, slug: string, theme: Theme) => `badge/${design}/${slug}${theme === 'auto' ? '' : `-${theme}`}.svg`;
export const badgeUrl = (design: Design, slug: string, theme: Theme) => `${SITE_URL}/${badgeFile(design, slug, theme)}`;

/** Every file under /badge/: each listed protocol in both designs and three themes, the neutral badge at the slug of
 *  each protocol the Atlas listed before, and at MISSING, where vercel.json sends any other name. */
export function badgeFiles(atlas: Atlas, { retired = [] as readonly string[] } = {}): { file: string; svg: string }[] {
  const out: { file: string; svg: string }[] = [];
  const slugs = [...atlas.protocols.map((p) => p.slug), ...retired.filter((slug) => !atlas.protocols.some((p) => p.slug === slug)), MISSING];
  for (const slug of slugs) {
    const s = summarize(atlas, slug);
    for (const design of DESIGNS) for (const theme of THEMES) out.push({ file: badgeFile(design, slug, theme), svg: badge(design, theme, s, atlas) });
  }
  return out;
}

/** The Markdown for a README: the badge, linked to the protocol's page. */
export const markdownCode = (s: Summary, design: Exclude<Design, 'compact'>, theme: Theme) => `[![${s.alt}](${badgeUrl(design, s.slug, theme)})](${s.link})`;

/** The HTML for a web page or a README: a <picture>. A shield's asks for the compact shield on a screen up to NARROW px
 *  wide. With the automatic theme it follows the reader's system theme on a web page and GitHub's own light or dark theme
 *  in a README. The shield's <img> has no size of its own, which GitHub would keep while it drops the style, so the
 *  compact one is not drawn at the height of the shield. */
export function htmlCode(s: Summary, design: Exclude<Design, 'compact'>, theme: Theme): string {
  const url = (d: Design, t: Theme) => badgeUrl(d, s.slug, t);
  const narrow = `(max-width: ${NARROW}px)`;
  const dark = '(prefers-color-scheme: dark)';
  const fixed = theme === 'auto' ? 'light' : theme;
  const sources: [string, string][] = [];
  if (design === 'shield') {
    if (theme === 'auto') sources.push([`${narrow} and ${dark}`, url('compact', 'dark')]);
    sources.push([narrow, url('compact', fixed)]);
  }
  if (theme === 'auto') sources.push([dark, url(design, 'dark')]);
  const size = design === 'card' ? ` width="${CARD_WIDTH}"` : '';
  const img = `<img src="${url(design, fixed)}" alt="${esc(s.alt)}"${size} style="max-width:100%;height:auto">`;
  if (!sources.length) return `<a href="${s.link}">\n  ${img}\n</a>`;
  return `<a href="${s.link}">\n  <picture>\n${sources.map(([media, src]) => `    <source media="${media}" srcset="${src}">\n`).join('')}    ${img}\n  </picture>\n</a>`;
}

/** A badge as a data: URL, for an <img> on the Developers page. */
export const dataUrl = (svgText: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
