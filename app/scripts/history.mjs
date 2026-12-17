// Adds what changed between the two reads of src/data/atlas.json to src/data/history.json, the record behind the protocol
// pages and Qanary Weekly. atlas.json only knows its last two reads; the history keeps every period, so nothing is lost
// when the Atlas is read again.
// Run from app/ after atlas.mjs has written new data:  node scripts/history.mjs
//
// It reads nothing from the chain. A period starts where the one before it ended. Running it again for a period that
// starts at the same read replaces that period, so a read can be repeated before it is published.
//
// The same limits as in atlas.mjs hold: a program is compared only when both reads have it, a change that was reversed in
// between does not show, and several redeploys in one period count once, with the date of the last one. The history
// names no signer key.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ATLAS = new URL('../src/data/atlas.json', import.meta.url);
const HISTORY = new URL('../src/data/history.json', import.meta.url);

const COUNTS = ['threshold', 'voters', 'members', 'time_lock_seconds', 'config_authority_kind'];
const pick = (o) => Object.fromEntries(COUNTS.map((k) => [k, o[k]]));

/** Who controls a program at one read: the kind, the account to open for it and its approvals. */
const side = (control, authority) => ({
  kind: control.kind,
  address: control.group ?? control.controller_program ?? authority,
  threshold: control.threshold,
  voters: control.voters,
  inferred: control.evidence === 'inferred',
});

/** The period atlas.json covers, with one event per change. */
export function periodOf(atlas) {
  const compared = atlas.programs.filter((p) => p.changes);
  const groups = atlas.groups.filter((g) => g.before);
  return {
    from: atlas.before_read_at,
    from_slot: atlas.before_slot,
    to: atlas.read_at,
    to_slot: atlas.slot,
    protocols: atlas.protocols.length,
    programs: atlas.programs.length,
    programs_compared: compared.length,
    multisigs_compared: groups.length,
    // Its transactions did not settle whether these multisigs have new signers.
    signers_not_determined: groups.filter((g) => g.signers_changed === null).length,
    redeployed: compared.filter((p) => p.changes.redeployed).map((p) => ({ program: p.id, date: p.last_deploy_date, slot: p.last_deploy_slot })),
    authorities: compared
      .filter((p) => p.changes.authority)
      .map((p) => ({ program: p.id, before: side(p.changes.authority.control, p.changes.authority.before), now: side(p.control, p.authority) })),
    multisigs: groups
      .filter((g) => g.signers_changed || COUNTS.some((k) => g[k] !== g.before[k]))
      .map((g) => ({ multisig: g.address, type: g.type, programs: g.programs, signers_changed: g.signers_changed, added: g.signers_added, removed: g.signers_removed, before: pick(g.before), now: pick(g) })),
  };
}

/** `history` with the period of `atlas`, newest first. Throws when it neither continues nor repeats the newest period. */
export function addPeriod(history, atlas) {
  const period = periodOf(atlas);
  const [newest] = history.periods;
  const rest = newest?.from === period.from ? history.periods.slice(1) : history.periods;
  if (rest.length > 0 && rest[0].to !== period.from) {
    throw new Error(`The newest period ends with the read of ${rest[0].to}, and atlas.json starts from the one of ${period.from}. Run atlas.mjs with --before set to the results of ${rest[0].to}.`);
  }
  return { schema: 1, periods: [period, ...rest] };
}

function main() {
  const read = (url, empty) => {
    try {
      return JSON.parse(readFileSync(url, 'utf8'));
    } catch (e) {
      if (empty && e.code === 'ENOENT') return empty;
      throw e;
    }
  };
  const next = addPeriod(read(HISTORY, { schema: 1, periods: [] }), read(ATLAS));
  writeFileSync(HISTORY, `${JSON.stringify(next, null, 1)}\n`);
  const [p] = next.periods;
  console.log(`${p.from} to ${p.to}: ${p.redeployed.length} of ${p.programs_compared} programs redeployed, ${p.authorities.length} new authorities, ${p.multisigs.length} multisigs changed, ${p.signers_not_determined} not determined. ${next.periods.length} period(s) in ${fileURLToPath(HISTORY)}.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 1;
  }
}
