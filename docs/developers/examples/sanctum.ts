// End to end with real data: SanctumSpl, the stake pool program that Sanctum runs and that several liquid staking tokens
// rely on. Loads the Atlas, shows what a wallet and an explorer would show, then checks the entry against the chain.
// Run with Node 22.18 or newer: node sanctum.ts [rpc url]
import { groupOf, links, loadAtlas, programOf, protocolsOf } from './atlas.ts';
import { explorerRows, walletNotice } from './describe.ts';
import { PUBLIC_RPC, rpcLabel, verifyProgram } from './verify.ts';

const SANCTUM_SPL = 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY';
const rpc = process.argv[2] ?? PUBLIC_RPC;

// 1. Load the file once. A real integration keeps it and fetches it again when it changes.
const atlas = await loadAtlas();
const program = programOf(atlas, SANCTUM_SPL);
if (!program) throw new Error('SanctumSpl is not in this Atlas file');
const group = groupOf(atlas, program.control.group);
const { runBy, usedBy } = protocolsOf(atlas, SANCTUM_SPL);

console.log(`Atlas read at ${atlas.read_at} (slot ${atlas.slot}); ${atlas.programs.length} programs, ${atlas.protocols.length} protocols\n`);
console.log('1. The entry');
console.log(`   ${program.label}: authority ${program.authority}, ${program.control.kind} ${program.control.group}`);
console.log(`   run by ${runBy.map((p) => p.name).join(', ')}; relied on by ${usedBy.length} more: ${usedBy.map((p) => p.name).join(', ')}`);
if (group) console.log(`   the multisig can upgrade ${group.programs.length} listed programs; ${group.ed25519_keys} of its ${group.members} members are Ed25519 keys\n`);

// 2. A wallet: the transaction calls SanctumSpl (and the System Program, which the Atlas does not have, so it gets no line).
console.log('2. In a wallet, before signing');
for (const line of walletNotice(atlas, [SANCTUM_SPL, '11111111111111111111111111111111'])) console.log(`   ${line}`);

// 3. An explorer: the program page.
console.log('\n3. In an explorer, on the program page');
for (const [label, value] of explorerRows(atlas, SANCTUM_SPL) ?? []) console.log(`   ${label.padEnd(22)} ${value}`);
console.log(`   ${'Watch in Telegram'.padEnd(22)} ${links.watch(SANCTUM_SPL)}`);

// 4. The chain now: the same facts, read again.
console.log(`\n4. Checked on chain, with ${rpcLabel(rpc)}`);
const result = await verifyProgram(atlas, SANCTUM_SPL, rpc);
console.log(`   read at slot ${result.slot}`);
for (const c of result.checks) console.log(`   ${c.same ? 'same   ' : 'differs'} ${c.field.padEnd(20)} atlas ${c.atlas} | chain ${c.chain}`);
for (const n of result.notChecked) console.log(`   not checked: ${n}`);
