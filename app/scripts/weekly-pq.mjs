// Writes into weekly.json what changed in post-quantum members during the newest issue of Qanary Weekly: from the PQ read
// made with the Atlas read the issue starts at, to the one made with the read it ends at. The draft of an issue runs it
// after pq-migration.mjs. Stored in the issue, the change stays as published when later reads come.
// Run from app/:  node scripts/weekly-pq.mjs --before <atlas.json of the read the issue starts at>
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pqChange } from '../src/data/pqChange.ts';

const WEEKLY = new URL('../src/data/weekly.json', import.meta.url);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The multisigs of an Atlas read, governance accounts left out. */
export const multisigsOf = (atlas) => atlas.groups.filter((g) => g.type !== 'governance').map((g) => g.address);

/**
 * The post-quantum part of `issue`. `reads`: the reads of pq.json, oldest first; `atlasBefore` and `atlasNow`: the Atlas reads
 * at the start and the end of the issue's period. Throws when they are not those reads, or when no PQ read was made with the
 * second. Without a PQ read at the start, nothing is compared: every multisig with a post-quantum member is `not_shown`.
 */
export function issuePq({ issue, periods, reads, atlasBefore, atlasNow }) {
  const period = periods.find((p) => p.to === issue.period_to) ?? fail(`history.json has no period that ends at ${issue.period_to}`);
  if (atlasNow.slot !== period.to_slot) fail('atlas.json is not the read the issue ends at');
  if (atlasBefore.slot !== period.from_slot) fail('--before is not the Atlas read the issue starts at');
  const at = (slot) => reads.findLast((r) => r.atlas_slot === slot) ?? null;
  const now = at(period.to_slot) ?? fail('pq.json has no read made with the Atlas read the issue ends at: run pq-migration.mjs');
  const before = at(period.from_slot);
  const lists = { before: multisigsOf(atlasBefore), now: multisigsOf(atlasNow) };
  return { read_at: now.read_at, before_read_at: before?.read_at ?? null, ...pqChange(before, now, lists) };
}

function fail(message) {
  throw new Error(message);
}

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { before: { type: 'string' } } });
  if (!values.before) fail('give --before <atlas.json of the read the issue starts at>');
  const text = readFileSync(WEEKLY, 'utf8');
  const weekly = JSON.parse(text);
  const [issue] = weekly.issues;
  const pq = read(new URL('../src/data/pq.json', import.meta.url));
  issue.pq = issuePq({
    issue,
    periods: read(new URL('../src/data/history.json', import.meta.url)).periods,
    reads: pq.history,
    atlasBefore: read(values.before),
    atlasNow: read(new URL('../src/data/atlas.json', import.meta.url)),
  });
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  writeFileSync(WEEKLY, `${JSON.stringify(weekly, null, 1)}\n`.replaceAll('\n', eol));
  const { comparable, added, removed, entered, left, not_shown } = issue.pq;
  console.log(`Issue ${issue.number}: ${JSON.stringify({ comparable, added, removed, entered, left, not_shown })}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`Stopped: ${e.message}`);
    process.exit(1);
  }
}
