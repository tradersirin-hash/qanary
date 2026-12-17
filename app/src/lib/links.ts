import type { Cluster } from './cluster.ts';

/** Public origin; canonical and og:url point here (see index.html). */
export const SITE_URL = 'https://qanary.xyz';
/** Fill in only when the GitHub repo is public. Empty hides every repo link. */
export const REPO_URL = 'https://github.com/tradersirin-hash/qanary';
export const X_URL = 'https://x.com/Qanaryxyz';
export const explorer = (cluster: Cluster, path: string) => `https://explorer.solana.com/${path}${cluster === 'devnet' ? '?cluster=devnet' : ''}`;
export const TELEGRAM_URL = 'https://t.me/qanaryxyz';
/** The username of the Qanary Watch bot, without @. Null hides every Follow button and every word about the bot. The bot answers
 *  a chat without access with how to ask for it, so the buttons also work while the beta is closed. */
export const WATCH_BOT: string | null = 'QanaryWatchBot';
/** Opens the bot in Telegram, where Start sends it `payload` (watch/src/commands.mjs lists them). */
export const botUrl = (bot: string, payload?: string) => `https://t.me/${bot}${payload ? `?start=${payload}` : ''}`;
/** Start makes the bot follow the protocol with this slug. */
export const followUrl = (bot: string, slug: string) => botUrl(bot, `p_${slug}`);
/** Start makes the bot follow one program, mint, multisig or stake pool. */
export const watchUrl = (bot: string, address: string) => botUrl(bot, `w_${address}`);
/** The PQ Key Registry: its README gives its status, and no program address yet. */
export const REGISTRY_URL = 'https://github.com/solana-program/pq-key-registry';
/** Solana's web faucet for devnet SOL, for when the RPC airdrop is rate-limited. */
export const FAUCET_URL = 'https://faucet.solana.com';
export const solscan = (addr: string) => `https://solscan.io/account/${addr}`;
/** A transaction on Solscan: an outbound link, never fetched. */
export const solscanTx = (signature: string) => `https://solscan.io/tx/${signature}`;
export const etherscan = (addr: string) => `https://etherscan.io/address/${addr}`;
export const STANDARDS = [
  { label: 'stdRfc', url: 'https://www.rfc-editor.org/rfc/rfc8554' },
  { label: 'stdSp', url: 'https://csrc.nist.gov/pubs/sp/800/208/final' },
  { label: 'stdIr', url: 'https://csrc.nist.gov/pubs/ir/8547/ipd' },
] as const;
