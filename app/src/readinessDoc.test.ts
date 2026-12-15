import { describe, expect, it } from 'vitest';
import raw from '../../docs/readiness/2026-11.md?raw';
import { t } from './copy';
import { CENSUS, TOKEN_TABLE, type CensusTable } from './data/readiness';

// The Readiness page shows census #1 in aggregates. Every figure and table cell must equal docs/readiness/2026-11.md.
const doc = raw.replace(/\r\n/g, '\n');
const summary = doc.split('## Summary')[1].split('\n## ')[0];
const cells = (line: string) => line.slice(1, -1).split('|').map((c) => c.trim().replace(/\*\*/g, ''));

/** Every "**Table N. Title**" of the doc with its header, rows and right-aligned (---:) columns. */
function docTables(): CensusTable[] {
  const lines = doc.split('\n');
  const out: CensusTable[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^\*\*Table \d+\. (.+)\*\*$/);
    if (!m) return;
    let j = i + 1;
    while (!lines[j].startsWith('|')) j++;
    const block: string[] = [];
    while (lines[j]?.startsWith('|')) block.push(lines[j++]);
    const [head, sep, ...rows] = block.map(cells);
    out.push({ title: m[1], head, rows, numeric: sep.flatMap((c, k) => (c.endsWith(':') ? [k] : [])) });
  });
  return out;
}

describe('the Readiness page and docs/readiness/2026-11.md', () => {
  it('has the doc title, read time and slot', () => {
    expect(doc.split('\n')[0]).toBe(`# ${t('censusTitle')}`);
    expect(doc).toContain(`Read from Solana mainnet on ${CENSUS.readAt}, slot ${CENSUS.slot}.`);
  });

  it('states each headline figure as the summary does', () => {
    const c = CENSUS;
    for (const piece of [
      `who can change ${c.programs} programs that hold or move user funds for the ${c.protocols} largest Solana DeFi protocols`,
      `add up to ${c.protocolsTvl}`,
      `who can mint or freeze ${c.tokens} large Solana tokens (${c.tokensValue} at`,
      `${c.upgradeable} of the ${c.programs} programs can be upgraded`,
      `${c.protocolsNoTimeLock} of the ${c.protocols} protocols depend on at least one program that can be upgraded with no time lock`,
      `${c.mintAuthority} of the ${c.tokens} tokens (${c.mintAuthorityValue}) have a mint authority`,
      `for ${c.singleKeyMint} of them (${c.singleKeyMintValue}) a single Ed25519 key can mint on its own`,
      `Every member of the ${c.multisigs} Squads and Coral multisigs`,
    ]) expect(summary, piece).toContain(piece);
  });

  it("quotes the summary's framing paragraph word for word", () => expect(summary).toContain(t('censusContext')));

  it('shows every table exactly as the doc has it', () => {
    expect(docTables()).toHaveLength(5);
    expect(CENSUS.tables).toEqual(docTables());
  });

  it('splits the tokens a single key can mint as the doc does', () => {
    const { singleKeyMint: all, singleKeyMintValue: value, singleKeyMintDirect: direct, singleKeyMintMultisig: multisig } = CENSUS;
    expect(doc).toContain(
      `**For ${all} tokens (${value}), one Ed25519 key can mint on its own:** ${direct} have a single key as mint authority, and ${multisig} use an SPL Token multisig with a threshold of 1 that lists at least one plain key.`,
    );
    expect(direct + multisig).toBe(all);
    const row = CENSUS.tables.find((x) => x.title === TOKEN_TABLE)!.rows.find((r) => r[0] === 'Single Ed25519 key')!;
    expect(row[1]).toBe(String(direct));
  });

  it("publishes the hash in the doc's hash line", () => {
    expect(CENSUS.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(doc).toContain(`Its SHA-256 is \`${CENSUS.sha256}\``);
  });
});

const APP = import.meta.glob<string>(['./**/*.{ts,tsx,mjs}', '!./**/*.test.{ts,tsx,mjs}'], { query: '?raw', import: 'default', eager: true });

describe('the app bundle', () => {
  it('imports no Markdown file and never the census inputs', () => {
    expect(Object.keys(APP).length).toBeGreaterThan(20);
    for (const [file, source] of Object.entries(APP)) {
      expect(source, file).not.toMatch(/inputs-\d{4}-\d{2}\.json/);
      expect(source, file).not.toMatch(/(\bfrom\s+|\bimport\s*\(\s*)['"][^'"]*\.md(\?raw)?['"]/);
    }
  });
});
