// Writes the two sample messages the site shows on /watch: an alert about a multisig, and a weekly summary.
// Usage: node watch/scripts/build-example.mjs   (from anywhere; reads and writes local files alone)
//
// The bot's own templates (src/messages.mjs) render them, so the page shows what a chat gets. Every address comes from the
// hash of a name below and is nobody's, and the numbers are invented; the page says so. scripts.test.mjs fails while
// app/src/data/watch-example.json differs from what this writes.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base58Encode, keyKind } from '../../app/src/lib/authority/keys.mjs';
import { renderEvent, weeklySummary } from '../src/messages.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const EXAMPLE_OUTPUT = 'app/src/data/watch-example.json';

/** An address that is the Ed25519 public key of nobody: the first hash of the name that is a point of the curve. */
function madeUp(name) {
  for (let i = 0; ; i++) {
    const address = base58Encode(createHash('sha256').update(`qanary watch example, ${name} ${i}`).digest());
    if (keyKind(address) === 'single_key') return address;
  }
}

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' };

/** The lines of a message in Telegram's HTML, each a list of { text, as? } with `as` "b" or "code". */
export function parseMessage(html) {
  return html.split('\n').map((line) => {
    const parts = [...line.matchAll(/<(b|code)>([^<]*)<\/\1>|([^<]+)/g)];
    if (parts.map((p) => p[0]).join('') !== line) throw new Error(`a tag the page does not show: ${line}`);
    return parts.map(([, as, inside, plain]) => ({ text: (inside ?? plain).replace(/&(lt|gt|quot|amp);/g, (e) => ENTITIES[e]), ...(as && { as }) }));
  });
}

export function buildExample() {
  const program = madeUp('program');
  const multisig = madeUp('multisig');
  const alert = renderEvent(
    {
      type: 'squads_changed',
      subject: multisig,
      slot: 388000000,
      threshold: [4, 4],
      members: [7, 8],
      added: [{ key: madeUp('new member'), mask: 7, kind: 'single_key' }],
    },
    { via: program },
  );
  const from = Date.UTC(2026, 11, 7);
  const weekly = weeklySummary({
    from,
    to: from + 7 * 86400000 - 1,
    addresses: 18,
    changes: [
      { subject: program, type: 'program_redeployed', n: 2 },
      { subject: multisig, type: 'squads_changed', n: 1 },
    ],
  });
  return `${JSON.stringify({ alert: parseMessage(alert), weekly: parseMessage(weekly) }, null, 1)}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(resolve(REPO, EXAMPLE_OUTPUT), buildExample());
  console.log(`build-example: wrote ${EXAMPLE_OUTPUT}`);
}
