import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { clusterConfig, parseCluster, type Cluster, type RpcEnv } from './src/lib/cluster.ts';
import { allowsConnect, connectSources } from './src/lib/csp.ts';
import { badgeFiles } from './src/badge/badge.ts';
import atlas from './src/data/atlas.json' with { type: 'json' };
import type { Atlas } from './src/data/atlas.ts';
import { LISTED } from './src/data/listed.ts';
import { feed, FEED_PATH } from './src/feed.ts';
import { cardFile, cardHtml, PAGE_CARDS, sitemap } from './src/pageCards.ts';
import vercel from './vercel.json' with { type: 'json' };

/** The index.html descriptions, naming where the Vault and the Bounty (the canary) run. */
function descriptions(canary: Cluster, vault: Cluster): Record<string, string> {
  const canaryOn = canary === vault ? '' : ` on ${canary}`;
  const allOn = canary === vault ? ` on ${canary}` : '';
  const sol = vault === 'devnet' ? 'devnet SOL' : 'SOL';
  return {
    '%QANARY_DESCRIPTION%': `Qanary shows who can change the Solana programs and tokens you rely on (one key, a multisig or a program) and which of those keys a future quantum computer could break. It also holds ${sol} behind LM-OTS post-quantum signatures and runs an on-chain canary bounty${canaryOn}. Unaudited research${allOn}.`,
    '%QANARY_TWITTER_DESCRIPTION%': `Who can change the Solana programs and tokens you rely on, and which of those keys a quantum computer could break. Plus a post-quantum ${vault} vault and an on-chain canary${canaryOn}. Unaudited research${allOn}.`,
  };
}

/** The origin of an RPC URL; null if it does not parse, which leaves its hint out. */
function origin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** index.html hints for the RPC hosts this build reads: a preconnect to the canary's cluster, which the home page reads
 *  first, then a dns-prefetch to the other cluster's if anything reads it (the Scan always reads mainnet). */
function rpcHints(canary: Cluster, vault: Cluster, env: RpcEnv): string {
  const other: Cluster = canary === 'devnet' ? 'mainnet' : 'devnet';
  const first = origin(clusterConfig(canary, env).rpc);
  const second = other === 'mainnet' || vault === 'devnet' ? origin(clusterConfig(other, env).rpc) : null;
  const tags = [first && `<link rel="preconnect" href="${first}" crossorigin />`, second && second !== first && `<link rel="dns-prefetch" href="${second}" />`];
  return tags.filter(Boolean).join('\n    ');
}

/** Fails the build on a VITE_CANARY_CLUSTER or VITE_VAULT_CLUSTER other than devnet or mainnet, and fills in the
 *  index.html descriptions and RPC hints for the clusters chosen. */
function clusters(env: Record<string, string>): Plugin {
  const canary = parseCluster('VITE_CANARY_CLUSTER', env.VITE_CANARY_CLUSTER);
  const vault = parseCluster('VITE_VAULT_CLUSTER', env.VITE_VAULT_CLUSTER);
  const text = { ...descriptions(canary, vault), '<!--qanary-rpc-hints-->': rpcHints(canary, vault, env) };
  return {
    name: 'qanary-clusters',
    transformIndexHtml: (html) => Object.entries(text).reduce((out, [placeholder, value]) => out.replaceAll(placeholder, value), html),
  };
}

/** Fails a build whose Solana RPCs the Content-Security-Policy in vercel.json would block, such as a VITE_SOLANA_RPC
 *  or VITE_DEVNET_RPC on a host its connect-src does not list: the site would load but could not read the chain. */
function rpcPolicy(env: RpcEnv): Plugin {
  const sources = connectSources(vercel);
  const blocked = (['devnet', 'mainnet'] as const)
    .map((cluster) => ({ name: cluster === 'devnet' ? 'VITE_DEVNET_RPC' : 'VITE_SOLANA_RPC', rpc: clusterConfig(cluster, env).rpc }))
    .filter(({ rpc }) => !allowsConnect(sources, rpc))
    // The origin only: a keyed RPC URL carries its API key.
    .map(({ name, rpc }) => `${origin(rpc) ?? 'a URL that does not parse'} (${name})`);
  return {
    name: 'qanary-rpc-policy',
    apply: 'build',
    buildStart() {
      if (blocked.length) {
        throw new Error(`The Content-Security-Policy in vercel.json would block ${blocked.join(' and ')}. Add the host to its connect-src or use a listed RPC.`);
      }
    },
  };
}

/** Writes one more HTML file for every page with a link card of its own (src/pageCards.ts): the finished index.html with
 *  that page's tags. Vercel serves it at the page's path. Also writes sitemap.xml, which lists every page, and feed.xml,
 *  the RSS feed of Qanary Weekly (src/feed.ts). */
function pageCards(): Plugin {
  return {
    name: 'qanary-page-cards',
    apply: 'build',
    // After Vite's own HTML plugin, which adds index.html to the bundle.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset') throw new Error('The build has no index.html to make the page cards from.');
      for (const card of PAGE_CARDS) this.emitFile({ type: 'asset', fileName: cardFile(card), source: cardHtml(String(index.source), card) });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() });
      this.emitFile({ type: 'asset', fileName: FEED_PATH.slice(1), source: feed() });
    },
  };
}

/** Writes the Qanary Badge files (src/badge/badge.ts) to /badge/: every listed protocol in each design and three themes,
 *  and the neutral badge for a protocol the Atlas listed before (src/data/listed.ts). They depend on atlas.json alone, not
 *  on the day of the build: every badge says "as of" before the date of its read. */
function badges(): Plugin {
  return {
    name: 'qanary-badges',
    apply: 'build',
    generateBundle() {
      const files = badgeFiles(atlas as Atlas, { retired: LISTED.map((p) => p.slug) });
      for (const { file, svg } of files) this.emitFile({ type: 'asset', fileName: file, source: svg });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  return { plugins: [react(), tailwindcss(), clusters(env), rpcPolicy(env), pageCards(), badges()] };
});
