// Types of the vector builders that the app's TypeScript tests use (vectors.mjs). The app has no allowJs, so an import
// of './fixtures/vectors.mjs' from a .ts file resolves to this file. Only the builders declared here can be imported
// from TypeScript.

/** A distinct address per n (1..255): 32 bytes of the value n. */
export declare const key: (n: number) => string;

export declare function mintBytes(options?: {
  mintAuthority?: string | null;
  supply?: number | bigint;
  decimals?: number;
  initialized?: number;
  freezeAuthority?: string | null;
  mintTag?: number;
  freezeTag?: number;
  size?: number;
  accountType?: number;
}): Uint8Array;

export declare function tokenAccountBytes(options?: {
  mint?: string;
  owner?: string;
  amount?: number | bigint;
  delegate?: string | null;
  state?: number;
  isNative?: number | bigint | null;
  delegatedAmount?: number | bigint;
  closeAuthority?: string | null;
  delegateTag?: number;
  nativeTag?: number;
  closeTag?: number;
  size?: number;
  accountType?: number;
}): Uint8Array;

export declare function splMultisigBytes(options: { m: number; n: number; initialized?: number; signers?: string[] }): Uint8Array;

export declare function governanceBytes(options?: { type?: number; realm?: string; governed?: string; length?: number }): Uint8Array;

/** An instruction in a jsonParsed transaction. */
export type Instruction = Record<string, unknown>;
export declare const ixAccounts: (programId: string, accounts: string[], stackHeight?: number | null) => Instruction;
export declare const ixParsed: (program: string, programId: string, type: string, info: Record<string, unknown>, stackHeight?: number | null) => Instruction;
export declare function parsedTx(options: {
  instructions: Instruction[];
  inner?: { index: number; instructions: Instruction[] }[];
  logs?: string[];
  version?: 'legacy' | number;
  blockTime?: number | null;
  slot?: number;
  signature?: string;
  err?: unknown;
}): Record<string, unknown>;
