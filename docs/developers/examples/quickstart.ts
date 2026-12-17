// Who can upgrade a Solana program, from the Qanary Atlas: one JSON file, no API key, no dependencies.
// Run with Node 22.18 or newer: node quickstart.ts [program id]
const ATLAS_URL = 'https://raw.githubusercontent.com/tradersirin-hash/qanary/main/app/src/data/atlas.json';
const id = process.argv[2] ?? 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY'; // SanctumSpl

type Control = { kind: string; group: string | null; threshold: number | null; voters: number | null; time_lock_seconds: number | null };
type Program = { id: string; label: string; authority: string | null; control: Control; last_deploy_date: string | null };

const res = await fetch(ATLAS_URL);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const atlas = (await res.json()) as { read_at: string; programs: Program[] };
const program = atlas.programs.find((p) => p.id === id);

if (!program) {
  console.log(`${id} is not in the Atlas read at ${atlas.read_at}. Scan reads any address: https://qanary.xyz/#a=${id}`);
} else {
  const c = program.control;
  const lock =
    c.time_lock_seconds !== null ? (c.time_lock_seconds > 0 ? `${c.time_lock_seconds} s` : 'none')
    : c.kind === 'squads_v3' || c.kind === 'coral' ? 'none: this kind of multisig cannot hold one'
    : c.kind === 'key' || c.kind === 'none' ? 'no approval step'
    : 'not determined';
  const approvals =
    c.threshold !== null ? `${c.threshold} of ${c.voters} must approve`
    : c.kind === 'governance' ? 'a proposal must pass'
    : c.kind === 'key' ? 'this key signs alone'
    : c.kind === 'none' ? 'no key can upgrade the code'
    : 'not determined';
  console.log(program.label);
  console.log(`  upgrade authority: ${program.authority ?? 'none: nobody can upgrade it'}`);
  console.log(`  controlled by:     ${c.kind}${c.group ? ` ${c.group}` : ''}`);
  console.log(`  approvals:         ${approvals}`);
  console.log(`  time lock:         ${lock}`);
  console.log(`  last deploy:       ${program.last_deploy_date ?? 'not known'}`);
  console.log(`  read at:           ${atlas.read_at}`);
}
