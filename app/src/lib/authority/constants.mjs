// Addresses, layouts and rule tables of the authority engine. Plain ESM with no imports: Node 22, browsers and
// Cloudflare Workers load it unchanged. Every table is read-only, so no state survives between runs of an isolate.

/** A Set that refuses add, delete and clear, for tables that are shared by every run of a module. */
export function frozenSet(values) {
  const set = new Set(values);
  const refuse = () => {
    throw new TypeError('read-only set');
  };
  set.add = refuse;
  set.delete = refuse;
  set.clear = refuse;
  return Object.freeze(set);
}

// ---------------------------------------------------------------------------------------------------------------
// Programs

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const NATIVE_LOADER = 'NativeLoader1111111111111111111111111111111';
export const LOADER_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111';
export const LOADER_V4 = 'LoaderV411111111111111111111111111111111111';
export const BPF_LOADER_2 = 'BPFLoader2111111111111111111111111111111111';
export const BPF_LOADER_1 = 'BPFLoader1111111111111111111111111111111111';

/** Owner program of an executable account → the loader name used in readiness rows. */
export const LOADERS = Object.freeze({
  [LOADER_UPGRADEABLE]: 'upgradeable',
  [LOADER_V4]: 'loader_v4',
  [BPF_LOADER_2]: 'bpf_loader_2',
  [BPF_LOADER_1]: 'bpf_loader_1',
  [NATIVE_LOADER]: 'native',
});
/** Loaders without an upgrade instruction: a program they own cannot be changed by any key. */
export const IMMUTABLE_LOADERS = frozenSet([BPF_LOADER_2, BPF_LOADER_1]);

export const SQUADS_V4 = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';
export const SQUADS_V3 = 'SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu';
/** The Coral (formerly Serum) multisig, github.com/coral-xyz/multisig, as deployed on mainnet. */
export const CORAL_MULTISIG = 'msigmtwzgXJHj2ext4XJjCDmpbcMuufFb5cHuwg6Xdt';
/** The SPL Governance program that Realms runs; every other entry of GOVERNANCE_PROGRAMS is a fork. */
export const SPL_GOVERNANCE = 'GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw';

/** SPL Governance instances: every programId in the Realms registry, public/realms/mainnet-beta.json of
 *  github.com/Mythic-Project/governance-ui (read 2026-11-07). Other forks are recognised by their
 *  "GOVERNANCE-INSTRUCTION:" log line, which spl-governance prints for every instruction. */
export const GOVERNANCE_PROGRAMS = frozenSet([
  'GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw', 'Ghope52FuF6HU3AAhJuAAyS2fiqbVhkAotb7YprL5tdS',
  'GqTPL6qRf5aUuqscLh8Rg2HTxPUXfhhAXDptTLhp1t2J', 'hgovkRU6Ghe1Qoyb54HdSLdqN7VtxaifBzRmh9jtd3S',
  'gUAedF544JeE6NYbQakQvribHykUNgaPJqcgf3UQVnY', 'DcG2PZTnj8s4Pnmp7xJswniCskckU5E6XsrKuyD7NYFK',
  '4ruGZqLoPVKX27Qm91Qjsqt5AzCtLrhmjKT8ubwHiVZu', 'AEauWRrpn9Cs6GXujzdp1YhMmv2288kBt3SdEcPYEerr',
  'AVoAYTs36yB5izAaBkxRG67wL1AMwG3vo41hKtUSb8is', 'G41fmJzd29v7Qmdi8ZyTBBYa98ghh3cwHBTexqCG1PQJ',
  'GovHgfDPyQ1GwazJTDY2avSVY8GGcpmCapmmCsymRaGe', 'pytGY6tWRgGinSCvRLnSv4fHfBTMoiDGiCsesmHWM6U',
  'J9uWvULFL47gtCPvgR3oN7W357iehn5WF2Vn9MJvcSxz', 'JPGov2SBA6f7XSJF5R4Si5jEJekGiyrwP2m7gSEqLUs',
  '5hAykmD4YGcQ7Am3N7nC9kyELq6CThAkU82nhNKDJiCy', 'gSF1T5PdLc2EutzwAyeExvdW27ySDtFp88ri5Aymah6',
  'GmtpXy362L8cZfkRmTZMYunWVe8TyRjX5B7sodPZ63LJ', 'GMpXgTSJt2nJ7zjD1RwbT2QyPhKqD2MjAZuEaLsfPYLF',
  'bqTjmeob6XTdfh12px2fZq4aJMpfSY1R1nHZ44VgVZD', '5sGZEdn32y8nHax7TxEyoHuPS3UXfPWtisgm8kqxat8H',
  'smfjietFKFJ4Sbw1cqESBTpPhF4CwbMwN8kBEC1e5ui', 'GovMaiHfpVPw8BAM1mbdzgmSZYDw2tdP32J2fapoQoYs',
  'GCockTxUjxuMdojHiABVZ5NKp6At8eTKDiizbPjiCo4m', 'HT19EcD68zn7NoCF79b2ucQF8XaMdowyPt5ccS6g1PUx',
  'GRNPT8MPw3LYY6RdjsgKeFji5kMiG1fSxnxDjDBu4s73', 'ALLGnZikNaJQeN4KCAbDjZRSzvSefUdeTpk18yfizZvT',
  'A7kmu2kUcnQwAVn8B4znQmGJeUrsJ1WEhYVMtmiBLkEr', 'MGovW65tDhMMcpEmsegpsdgvzb6zUwGsNjhXFxRAnjd',
  'jdaoDN37BrVRvxuXSeyR7xE5Z9CAoQApexGrQJbnj6V', 'GMnke6kxYvqoAXgbFGnu84QzvNHoqqTnijWSXYYTFQbB',
  'Di9ZVJeJrRZdQEWzAFYmfjukjR5dUQb7KMaDmv34rNJg', 'jtogvBNH3WBSWDYD5FJfQP2ZxNTuf82zL8GkEhPeaJx',
  'dgov7NC8iaumWw3k8TkmLDybvZBCmd1qwxgLAGAsWxf', 'GovRp7uazvmYkQ7gqjdfjKFwr6pHDcYFWH3SP9DHzdtR',
]);

/** spl-governance GovernanceAccountType values of a governance account (program/src/state/enums.rs): GovernanceV1 3,
 *  ProgramGovernanceV1 4, MintGovernanceV1 9, TokenGovernanceV1 10, GovernanceV2 18, ProgramGovernanceV2 19,
 *  MintGovernanceV2 20, TokenGovernanceV2 21. Realms, proposals, vote records and the other accounts of the program
 *  carry other values. */
export const GOVERNANCE_ACCOUNT_TYPES = frozenSet([3, 4, 9, 10, 18, 19, 20, 21]);

/** The SPL stake pool program. A scanned pool is recognised under this id only; a pool found through a transaction
 *  may belong to any program, as in readiness.mjs, and is confirmed by derivation and layout. */
export const STAKE_POOL_PROGRAMS = frozenSet(['SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy']);

/** Runtime, token and loader programs: they execute a PDA's signature but never hold one, so they are never named
 *  as the controller of a PDA, and Watch follows nothing at these addresses. */
export const PLUMBING = frozenSet([
  SYSTEM_PROGRAM, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, NATIVE_LOADER, LOADER_UPGRADEABLE, LOADER_V4,
  BPF_LOADER_2, BPF_LOADER_1,
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', // Associated Token Account
  'ComputeBudget111111111111111111111111111111',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo',
  'AddressLookupTab1e1111111111111111111111111', 'Stake11111111111111111111111111111111111111',
  'Vote111111111111111111111111111111111111111', 'Config1111111111111111111111111111111111111',
  'Ed25519SigVerify111111111111111111111111111', 'KeccakSecp256k11111111111111111111111111111',
  'Secp256r1SigVerify1111111111111111111111111',
]);

// ---------------------------------------------------------------------------------------------------------------
// Account layouts

/** Anchor account discriminators: the first 8 bytes of sha256("account:<Name>"). Hard-coded so that no module needs
 *  a hash at load time; keys.parity.test.mjs recomputes them. Coral's multisig account is also named "Multisig", so
 *  it carries the Squads v4 discriminator and only the owner program tells them apart. */
export const DISC = Object.freeze({ squadsV4Multisig: 'e07479ba44a14fec', squadsV3Ms: '4676096cfed71f78' });

/** Token account sizes without extensions. A Token-2022 mint or account with extensions is longer and carries its
 *  type at byte 165 (1 mint, 2 account); Token-2022 never sizes one to exactly MULTISIG bytes. */
export const TOKEN_SIZES = Object.freeze({ mint: 82, account: 165, multisig: 355 });

// ---------------------------------------------------------------------------------------------------------------
// Rule tables

/** Fields of parsed instructions whose account must sign (loader upgrade/setAuthority, token transfer/mintTo/burn/
 *  closeAccount, system transfer/createAccount, stake withdraw...). `initialize*` instructions are skipped: there
 *  these fields name a future authority, not a signer. */
export const SIGNER_FIELDS = Object.freeze(['authority', 'multisigAuthority', 'mintAuthority', 'multisigMintAuthority', 'freezeAuthority', 'multisigFreezeAuthority', 'withdrawAuthority', 'stakeAuthority', 'nonceAuthority', 'owner', 'multisigOwner', 'source', 'sourceBase']);

/** Authorities the token program checks with `validate_owner`, which accepts an SPL Token multisig; the token-metadata
 *  and token-group update authorities and the confidential-transfer authority must sign themselves (as in solana.ts). */
export const NO_MULTISIG_FIELDS = frozenSet(['tokenMetadata.updateAuthority', 'tokenGroup.updateAuthority', 'confidentialTransferMint.authority']);

/** A few Token-2022 extension settings worth keeping next to their authorities. */
export const EXTENSION_DETAILS = Object.freeze({
  transferHook: Object.freeze(['programId']),
  pausableConfig: Object.freeze(['paused']),
  defaultAccountState: Object.freeze(['accountState']),
  scaledUiAmountConfig: Object.freeze(['multiplier', 'newMultiplier', 'newMultiplierEffectiveTimestamp']),
  interestBearingConfig: Object.freeze(['currentRate']),
  transferFeeConfig: Object.freeze(['newerTransferFee']),
  confidentialTransferMint: Object.freeze(['autoApproveNewAccounts']),
});

/** Readiness classes in the order the census ranks them when it counts each protocol once (see readiness.mjs). */
export const CLASS_ORDER = Object.freeze(['single_key', 'spl_multisig', 'pda_unknown', 'pda_other', 'squads_v3', 'squads_v4', 'spl_governance', 'builtin', 'none', 'closed']);
/** Classes of a row that could not be read. */
export const UNRESOLVED_CLASSES = Object.freeze(['missing', 'error']);

// ---------------------------------------------------------------------------------------------------------------
// RPC

/** The engine only reads. Anything else is refused before a request is made. getFirstAvailableBlock and getBlockTime
 *  give the start of the history an RPC serves. */
export const READ_METHODS = frozenSet([
  'getAccountInfo', 'getMultipleAccounts', 'getSignaturesForAddress', 'getTransaction', 'getSlot', 'getTokenSupply',
  'getFirstAvailableBlock', 'getBlockTime',
]);
/** JSON-RPC errors worth retrying on the same endpoint (node behind, block not yet available, internal error). */
export const RETRYABLE_RPC_CODES = frozenSet([-32004, -32005, -32014, -32603]);
/** getMultipleAccounts takes at most this many addresses per call. */
export const MAX_MULTIPLE_ACCOUNTS = 100;
