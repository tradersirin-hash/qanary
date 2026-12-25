import { address, createSolanaRpc } from '@solana/kit';
import { controllerOfAccount, SCAN_LIMITS, type ControllerFacts } from './authority/index.mjs';
import { clusterConfig } from './cluster';

// The key tracker's read of its multisigs in the visitor's browser. The page loads this file with the chain SDK when it needs
// it, as the Atlas does for its check. components/keysFacts.ts says what the accounts mean.

/** The public RPC refuses more accounts in one call. */
const PER_CALL = SCAN_LIMITS.accountsPerCall;
/** Requests in flight at once. */
const AT_ONCE = 3;

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Reads every address as a controller account: null for one that is none, or that has no account. `slot`: the lowest slot a
 *  reply came from. Rejects when a request fails, so a count never leaves a multisig out. */
export async function readControllers(addresses: readonly string[], signal: AbortSignal): Promise<{ slot: number; facts: Map<string, ControllerFacts | null> }> {
  const rpc = createSolanaRpc(clusterConfig('mainnet', import.meta.env).rpc);
  const facts = new Map<string, ControllerFacts | null>();
  let slot = Infinity;
  let next = 0;
  const worker = async () => {
    while (next < addresses.length) {
      const part = addresses.slice(next, (next += PER_CALL));
      const { context, value } = await rpc.getMultipleAccounts(part.map((a) => address(a)), { encoding: 'base64' }).send({ abortSignal: signal });
      slot = Math.min(slot, Number(context.slot));
      value.forEach((account, i) => facts.set(part[i], account && controllerOfAccount(part[i], { owner: account.owner, bytes: bytesOf(account.data[0]) })));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { slot, facts };
}
