import { describe, expect, it } from 'vitest';
import { ATLAS } from '../data/atlas';
import { LISTED, retiredProtocol } from '../data/listed';
import { riskWordingHits } from '../riskWording';
import guide from '../../../docs/developers/README.md?raw';
import readme from '../../../README.md?raw';
import vercel from '../../vercel.json';
import {
  altOf,
  badge,
  badgeFiles,
  badgeUrl,
  badgeWords,
  CARD_TEXT,
  CARD_WIDTH,
  DESIGNS,
  FORBIDDEN,
  htmlCode,
  markdownCode,
  MEASURED,
  MISSING,
  NARROW,
  summarize,
  textWidth,
  THEMES,
  wrap,
  type Summary,
} from './badge';

// The day of the read, written here and not taken from badge.ts, so a new read of the Atlas needs no change in this file.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const READ = new Date(ATLAS.read_at);
const MONTH = MONTHS[READ.getUTCMonth()];
const LONG_DAY = `${READ.getUTCDate()} ${MONTH} ${READ.getUTCFullYear()}`;
const DAY = `${READ.getUTCDate()} ${MONTH === 'September' ? 'Sept' : MONTH.slice(0, 3)} ${READ.getUTCFullYear()}`;
const all = ATLAS.protocols.map((p) => summarize(ATLAS, p.slug)!);
const of = (slug: string) => all.find((s) => s.slug === slug)!;
/** The words a badge draws, from its <text> elements. */
const drawn = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const sizeOf = (svg: string) => {
  const [, w, h] = /<svg[^>]* width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
  return { w: Number(w), h: Number(h) };
};

describe('what a badge says', () => {
  it('has a badge for every protocol of the Atlas, in each design and three themes', () => {
    expect(all).toHaveLength(ATLAS.protocols.length);
    for (const s of all) for (const design of DESIGNS) for (const theme of THEMES) expect(badge(design, theme, s, ATLAS)).toMatch(/^<svg [^>]*role="img"/);
  });

  it('never says verified, safe, secure, certified or anything that rates', () => {
    for (const s of [...all, null]) {
      const words = badgeWords(s, ATLAS).join('\n');
      expect(words, s?.slug).not.toMatch(FORBIDDEN);
      expect(riskWordingHits(words), s?.slug).toEqual([]);
    }
    expect(altOf('X')).not.toMatch(FORBIDDEN);
  });

  it('says a multisig by its threshold, and the date of the read', () => {
    const s = of('sanctum');
    expect(drawn(badge('shield', 'light', s, ATLAS))).toEqual(['Qanary', 'Upgrade authority · 6 of 11', `as of ${DAY}`]);
    expect(drawn(badge('compact', 'light', s, ATLAS))).toEqual(['Qanary', `as of ${DAY}`, 'Upgrade authority · 6 of 11']);
    expect(drawn(badge('card', 'light', s, ATLAS))).toEqual(['QANARY ATLAS', `As of ${DAY}`, 'Upgrade authority: 6 of 11', 'Sanctum · 4 programs · Squads v3 multisig', 'no time lock']);
    expect(s.sentence).toBe(
      `Qanary Atlas, read ${LONG_DAY}: Sanctum's 4 programs: an upgrade needs 6 of the 11 voting members of one Squads v3 multisig; no time lock.`,
    );
  });

  it('says "inferred" in every design wherever a controller was inferred, not read from an account', () => {
    const inferred = all.filter((s) => s.inferred > 0);
    expect(inferred.map((s) => s.slug).sort()).toEqual(['chainlink', 'layerzero', 'portal']);
    for (const s of inferred) {
      for (const design of DESIGNS) expect(drawn(badge(design, 'auto', s, ATLAS)).join(' '), `${s.slug} ${design}`).toMatch(/inferred/);
      expect(s.sentence).toMatch(/inferred from past transactions, not confirmed/);
    }
    expect(drawn(badge('shield', 'light', of('chainlink'), ATLAS))[1]).toBe('Upgrade authority · a program, inferred');
    expect(drawn(badge('shield', 'light', of('layerzero'), ATLAS))[1]).toBe('Upgrade authority · 3 controllers, 1 inferred');
    expect(drawn(badge('shield', 'light', of('portal'), ATLAS))[1]).toBe('Upgrade authority · 2 controllers, inferred');
    // A controller that was read is never called inferred.
    for (const s of all.filter((x) => x.inferred === 0)) expect(badgeWords(s, ATLAS).join(' '), s.slug).not.toMatch(/inferred/);
  });

  it("keeps a protocol's own programs apart from the ones it relies on", () => {
    const jupiter = of('jupiter');
    expect(jupiter).toMatchObject({ scope: 'own', programs: 11, value: '4 multisigs', notCounted: ['SanctumSplMulti stake pool'] });
    const card = drawn(badge('card', 'light', jupiter, ATLAS)).join(' ');
    expect(card).toContain('Jupiter · 11 own programs');
    expect(card).toContain('Not counted: SanctumSplMulti stake pool, which Jupiter relies on');
    expect(jupiter.sentence).toContain("Jupiter's 11 own programs");
    expect(jupiter.sentence).toContain('Jupiter also relies on SanctumSplMulti stake pool, which this badge does not count');
    // A protocol with no program of its own: the badge says what it relies on, by name.
    const hsol = of('helius-staked-sol');
    expect(hsol).toMatchObject({ scope: 'uses', via: 'SanctumSpl stake pool', value: '6 of 11' });
    expect(drawn(badge('shield', 'light', hsol, ATLAS))[1]).toBe('Relies on SanctumSpl · 6 of 11');
    expect(drawn(badge('card', 'light', hsol, ATLAS)).join(' ')).toContain('Helius Staked SOL (hSOL) relies on SanctumSpl stake pool');
    // "Own" only where there is something else to tell it from.
    expect(drawn(badge('card', 'light', of('sanctum'), ATLAS)).join(' ')).not.toContain('own program');
    for (const s of all) {
      const card = drawn(badge('card', 'light', s, ATLAS)).join(' ');
      expect(card.includes('Not counted:'), s.slug).toBe(s.notCounted.length > 0);
      expect(s.scope === 'uses' ? card.includes(' relies on ') : true, s.slug).toBe(true);
    }
  });

  it('never reads an undetermined Squads v4 time lock as none', () => {
    const v4 = ATLAS.programs.find((p) => p.control.kind === 'squads_v4')!;
    const atlas = {
      ...ATLAS,
      protocols: [{ name: 'Test', slug: 'test', category: 'Test', note: null, programs: [{ id: v4.id, relation: 'own' as const }] }],
      programs: [{ ...v4, control: { ...v4.control, time_lock_seconds: null } }],
    };
    const s = summarize(atlas, 'test')!;
    expect(s.lock).toBe('time lock not determined');
    expect(badgeWords(s, atlas).join(' ')).not.toMatch(/no time lock/);
    const none = summarize({ ...atlas, programs: [{ ...v4, control: { ...v4.control, time_lock_seconds: 0 } }] }, 'test')!;
    expect(none.lock).toBe('no time lock');
  });
});

describe('fit on a phone', () => {
  it('draws every card 320 px wide, with each line inside it', () => {
    for (const s of [...all, null]) {
      for (const theme of THEMES) {
        const svg = badge('card', theme, s, ATLAS);
        expect(sizeOf(svg).w, s?.slug).toBe(CARD_WIDTH);
        for (const line of drawn(svg).slice(2)) expect(textWidth(line, 13, true) <= CARD_TEXT || textWidth(line, 11) <= CARD_TEXT, `${s?.slug}: ${line}`).toBe(true);
      }
    }
  });

  it('keeps every shield narrower than a README above the narrow screen, and the compact one within a 320 px phone', () => {
    for (const s of [...all, null]) {
      // A README on GitHub leaves the screen less 32 px; a 320 px phone leaves 288 px, and the Developers page 261 px.
      expect(sizeOf(badge('shield', 'light', s, ATLAS)).w, s?.slug).toBeLessThanOrEqual(NARROW - 32);
      const compact = sizeOf(badge('compact', 'light', s, ATLAS));
      expect(compact.w, s?.slug).toBeLessThanOrEqual(261);
      expect(compact.h).toBe(36);
    }
  });

  it('breaks a card line between the parts of a list, and never inside a name', () => {
    expect(wrap('Jupiter · 11 own programs · 4 Squads v4 multisigs · time locks from none to 24 h', CARD_TEXT, 11)).toEqual([
      'Jupiter · 11 own programs · 4 Squads v4 multisigs',
      'time locks from none to 24 h',
    ]);
    for (const s of all) {
      const lines = drawn(badge('card', 'light', s, ATLAS));
      for (const name of [s.name, s.via, ...s.notCounted, 'not confirmed']) {
        if (name && lines.join(' ').includes(name)) expect(lines.some((line) => line.includes(name)), `${s.slug}: ${name}`).toBe(true);
      }
    }
  });

  it('measures every character it draws', () => {
    for (const s of [...all, null]) for (const line of badgeWords(s, ATLAS)) for (const ch of line) expect(MEASURED.has(ch), `${JSON.stringify(ch)} in ${line}`).toBe(true);
  });
});

describe('themes', () => {
  it('gives a light or dark badge its colours as attributes, and the automatic one both sets under prefers-color-scheme', () => {
    const s = of('sanctum');
    for (const design of DESIGNS) {
      for (const theme of ['light', 'dark'] as const) expect(badge(design, theme, s, ATLAS)).not.toContain('<style>');
      const auto = badge(design, 'auto', s, ATLAS);
      expect(auto).toMatch(/<style>.*@media \(prefers-color-scheme:dark\)\{.*\}<\/style>/);
    }
    expect(badge('shield', 'light', s, ATLAS)).toContain('fill="#0b0d10"');
    expect(badge('shield', 'dark', s, ATLAS)).toContain('fill="#ffda43"');
  });

  it('sends each badge with a policy that lets its own <style> apply, and a neutral one for any name it does not have', () => {
    const rule = vercel.headers.find((r) => r.source === '/badge/(.*)')!;
    expect(rule.headers).toContainEqual({ key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'" });
    // The site's own policy, which has no 'unsafe-inline', is not sent with a badge.
    const site = vercel.headers.find((r) => r.headers.some((h) => h.key === 'Content-Security-Policy' && h.value.includes('connect-src')))!;
    expect(new RegExp(`^${site.source}$`).test('/badge/shield/sanctum.svg')).toBe(false);
    expect(new RegExp(`^${site.source}$`).test('/atlas')).toBe(true);
    for (const design of DESIGNS) expect(vercel.rewrites).toContainEqual({ source: `/badge/${design}/:file`, destination: `/badge/${design}/${MISSING}.svg` });
  });
});

describe('freshness and old links', () => {
  it('writes "as of" before the date in every design, so a badge stays true until the next read, and the files do not depend on the day of the build', () => {
    for (const s of [...all, null]) {
      for (const design of DESIGNS) {
        const words = drawn(badge(design, 'light', s, ATLAS));
        expect(words.filter((w) => w.includes(DAY)), `${design} ${s?.slug}`).toEqual([design === 'card' ? `As of ${DAY}` : `as of ${DAY}`]);
      }
    }
    expect(JSON.stringify(badgeFiles(ATLAS))).toBe(JSON.stringify(badgeFiles(ATLAS)));
  });

  it('lists every protocol of the Atlas among those it has ever listed', () => {
    const listed = new Set(LISTED.map((p) => p.slug));
    for (const p of ATLAS.protocols) expect(listed.has(p.slug), p.slug).toBe(true);
    expect(new Set(LISTED.map((p) => p.slug)).size).toBe(LISTED.length);
  });

  it('keeps a neutral badge at the address of a protocol that left the Atlas', () => {
    const atlas = { ...ATLAS, protocols: ATLAS.protocols.filter((p) => p.slug !== 'sanctum') };
    expect(retiredProtocol('sanctum', atlas.protocols)).toEqual({ slug: 'sanctum', name: 'Sanctum' });
    expect(retiredProtocol('sanctum', ATLAS.protocols)).toBeNull();
    expect(retiredProtocol('never-listed', atlas.protocols)).toBeNull();
    const files = badgeFiles(atlas, { retired: LISTED.map((p) => p.slug) });
    const shield = files.find((f) => f.file === 'badge/shield/sanctum.svg')!;
    expect(drawn(shield.svg)).toEqual(['Qanary', 'Not in the current Atlas', `as of ${DAY}`]);
    expect(files.find((f) => f.file === 'badge/card/sanctum-dark.svg')).toBeDefined();
    expect(files.find((f) => f.file === `badge/shield/${MISSING}.svg`)).toBeDefined();
  });

  it('writes every file once: each protocol, design and theme, and the neutral badge', () => {
    const files = badgeFiles(ATLAS, { retired: LISTED.map((p) => p.slug) });
    expect(files).toHaveLength((ATLAS.protocols.length + 1) * DESIGNS.length * THEMES.length);
    expect(new Set(files.map((f) => f.file)).size).toBe(files.length);
  });
});

describe('the code a project copies', () => {
  const s: Summary = of('sanctum');

  it('carries no date and no number in its alternative text, so it stays true when the badge changes', () => {
    for (const x of all) {
      expect(x.alt, x.slug).toBe(altOf(x.name));
      expect(x.alt.replace(x.name, ''), x.slug).not.toMatch(/\d|Dec|Jan|of \d/);
    }
    for (const design of ['shield', 'card'] as const) {
      for (const theme of THEMES) {
        for (const code of [markdownCode(s, design, theme), htmlCode(s, design, theme)]) {
          for (const fact of [String(READ.getUTCFullYear()), DAY, '6 of 11']) expect(code).not.toContain(fact);
          expect(code).toContain('https://qanary.xyz/protocol/sanctum');
        }
      }
    }
  });

  it('links each theme to its file, the automatic HTML to both through <picture>, and the shield to the compact one on a narrow screen', () => {
    expect(markdownCode(s, 'shield', 'auto')).toBe(
      '[![Qanary Atlas badge for Sanctum: who can upgrade the programs it runs on, and the date of the read](https://qanary.xyz/badge/shield/sanctum.svg)](https://qanary.xyz/protocol/sanctum)',
    );
    const html = htmlCode(s, 'card', 'auto');
    expect(html).toContain(`<source media="(prefers-color-scheme: dark)" srcset="${badgeUrl('card', 'sanctum', 'dark')}">`);
    expect(html).toContain(`<img src="${badgeUrl('card', 'sanctum', 'light')}"`);
    expect(htmlCode(s, 'card', 'dark')).toBe(
      `<a href="https://qanary.xyz/protocol/sanctum">\n  <img src="https://qanary.xyz/badge/card/sanctum-dark.svg" alt="${s.alt}" width="320" style="max-width:100%;height:auto">\n</a>`,
    );
    expect(htmlCode(s, 'shield', 'auto')).toBe(
      [
        '<a href="https://qanary.xyz/protocol/sanctum">',
        '  <picture>',
        '    <source media="(max-width: 480px) and (prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/compact/sanctum-dark.svg">',
        '    <source media="(max-width: 480px)" srcset="https://qanary.xyz/badge/compact/sanctum-light.svg">',
        '    <source media="(prefers-color-scheme: dark)" srcset="https://qanary.xyz/badge/shield/sanctum-dark.svg">',
        `    <img src="https://qanary.xyz/badge/shield/sanctum-light.svg" alt="${s.alt}" style="max-width:100%;height:auto">`,
        '  </picture>',
        '</a>',
      ].join('\n'),
    );
    // The developer guide shows this code as the site writes it.
    expect(guide.replace(/\r\n/g, '\n')).toContain(`\`\`\`html\n${htmlCode(s, 'shield', 'auto')}\n\`\`\``);
    expect(guide.replace(/\r\n/g, '\n')).toContain(`\`\`\`md\n${markdownCode(s, 'shield', 'auto')}\n\`\`\``);
    // So does the repository's README, which also shows the badge itself with the same HTML.
    const front = readme.replace(/\r\n/g, '\n');
    expect(front).toContain(`\`\`\`html\n${htmlCode(s, 'shield', 'auto')}\n\`\`\``);
    expect(front).toContain(`\`\`\`md\n${markdownCode(s, 'shield', 'auto')}\n\`\`\``);
    expect(front.split(htmlCode(s, 'shield', 'auto')).length - 1).toBe(2);
    // GitHub drops the style and keeps a height, which would draw the 36 px compact shield at 20 px.
    expect(htmlCode(s, 'shield', 'light')).not.toMatch(/height="|width="/);
    expect(htmlCode(s, 'shield', 'light')).toContain('<source media="(max-width: 480px)" srcset="https://qanary.xyz/badge/compact/sanctum-light.svg">');
  });
});
