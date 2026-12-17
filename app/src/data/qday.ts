import type { Key } from '../copy';
import { REGISTRY_URL } from '../lib/links';

/** The day every entry, the PQ Key Registry and the related sites were last checked against their pages. The texts of /qday
 *  and the Atlas that state this day take it from here: move it only after all of them were read again. */
export const CHECKED = '2026-12-17';

// Every entry carries its date and the page it came from. PqStatus.test.tsx pins the list of sources: add an entry only with
// a dated, linked source.
export type Entry = { date: string; text: Key; url: string };

/** The largest elliptic-curve key broken on a quantum computer so far: the home status strip, Scan's Today line and the footer. */
export const RECORD = {
  bits: 15,
  targetBits: 256,
  date: '2026-04-24',
  url: 'https://thequantuminsider.com/2026/04/24/project-eleven-q-day-prize-quantum-ecc-attack/',
};

/** Expert survey odds of a cryptographically relevant quantum computer within 10 years: the home status strip. */
export const ODDS = {
  value: '28–49%',
  date: '2026-03-09',
  url: 'https://globalriskinstitute.org/publication/quantum-threat-timeline-report-2025b/',
};

/** What /qday says about the PQ Key Registry comes from its README and, at this commit, its specification. */
export const REGISTRY_SPEC_URL = 'https://github.com/solana-program/pq-key-registry/blob/ebb7d735c98912594d6be158b09704afa50589ce/docs/PROTOCOL.md';
/** Anza's post of 3 December 2026 on the registry, which calls a halt of the network the worst case. */
export const ANZA_REGISTRY_URL = 'https://www.anza.xyz/blog/solanas-post-quantum-path-in-the-ai-era';

/** Newest first in each group. A post has the day it was published, and a page that is kept up to date, such as a repository
 *  or a roadmap, the day of its last change that was read. The two SIMDs under way have the day they were opened, which their
 *  texts say. */
export const SOLANA_STATUS: Entry[] = [
  { date: '2026-12-17', text: 'pqTimeline', url: 'https://solana.com/news/solana-accelerates-post-quantum-roadmap-to-february-including-consensus' },
  { date: '2026-12-17', text: 'pqRegistryCode', url: REGISTRY_URL },
  { date: '2026-12-16', text: 'pqSimd772', url: 'https://github.com/solana-foundation/solana-improvement-documents/pull/772' },
  { date: '2026-12-14', text: 'pqSquadsTest', url: 'https://x.com/SimkinStepan/status/2132535269802811651' },
  { date: '2026-12-14', text: 'pqUpdateDecember', url: 'https://solana.com/news/post-quantum-update-december-14' },
  { date: '2026-12-09', text: 'pqWorkingGroup', url: 'https://solana.com/news/announcing-solanas-post-quantum-working-group' },
  { date: '2026-12-08', text: 'pqSimd759', url: 'https://github.com/solana-foundation/solana-improvement-documents/pull/759' },
  { date: '2026-12-07', text: 'pqSquads', url: 'https://altitude.xyz/blog/asset-defense-framework' },
  { date: '2026-12-03', text: 'pqRecoveryKeys', url: 'https://solana.com/news/solana-is-going-post-quantum' },
  { date: '2026-12-03', text: 'pqSeedProof', url: 'https://solana.com/news/solana-is-going-post-quantum' },
  { date: '2026-12-03', text: 'pqAnzaRegistry', url: ANZA_REGISTRY_URL },
  { date: '2026-06-17', text: 'pqSimd461', url: 'https://github.com/solana-foundation/solana-improvement-documents/pull/461' },
  { date: '2026-04-27', text: 'pqPlan', url: 'https://www.coindesk.com/tech/2026/04/27/solana-developers-outline-plan-to-protect-network-from-quantum-threats' },
  { date: '2026-04-27', text: 'pqAnza', url: 'https://www.anza.xyz/blog/securing-solana-against-a-powerful-quantum-adversary' },
];

export const OTHER_CHAINS: Entry[] = [
  { date: '2026-12-10', text: 'pqEthereum', url: 'https://ethereum.org/roadmap/security/quantum-resistance/' },
  { date: '2026-12-04', text: 'pqBitcoin', url: 'https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki' },
  { date: '2026-11-19', text: 'pqAlgorand', url: 'https://algorand.co/blog/post-quantum-security-frequently-asked-questions' },
];

export const HARDWARE: Entry[] = [
  { date: RECORD.date, text: 'pqRecord', url: RECORD.url },
  { date: ODDS.date, text: 'pqOdds', url: ODDS.url },
];
