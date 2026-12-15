/** Census #1, docs/readiness/2026-11.md, in aggregates only: what the Readiness page shows. readinessDoc.test.ts keeps
 *  every figure and table cell equal to the doc. Never import the doc (its method names the protocols and tokens) or
 *  its inputs file (addresses) into the app. */
export type CensusTable = { title: string; head: string[]; rows: string[][]; numeric: number[] };

/** The table the Readiness page adds the single-key note to. */
export const TOKEN_TABLE = 'Tokens by mint and freeze authority';

export const CENSUS: {
  doc: string; readAt: string; slot: string; programs: number; upgradeable: number; protocols: number; protocolsTvl: string;
  protocolsNoTimeLock: number; tokens: number; tokensValue: string; mintAuthority: number; mintAuthorityValue: string;
  singleKeyMint: number; singleKeyMintValue: string; singleKeyMintDirect: number; singleKeyMintMultisig: number; multisigs: number; sha256: string; tables: CensusTable[];
} = {
  doc: 'docs/readiness/2026-11.md',
  readAt: '7 November 2026 at 08:24:12 UTC',
  slot: '466,443,963',
  programs: 62,
  upgradeable: 61,
  protocols: 25,
  protocolsTvl: '$11.97B',
  protocolsNoTimeLock: 18,
  tokens: 22,
  tokensValue: '$29.38B',
  mintAuthority: 17,
  mintAuthorityValue: '$21.64B',
  singleKeyMint: 5,
  singleKeyMintValue: '$3.80B',
  // The two parts of singleKeyMint. The token table shows only the first as "Single Ed25519 key".
  singleKeyMintDirect: 2,
  singleKeyMintMultisig: 3,
  multisigs: 26,
  sha256: '334b03a1f201c808b02f43e2e1be05e2461aa47726108eb1714a07d31e1b91b0',
  tables: [
    {
      title: 'Programs by who can upgrade them',
      head: ['Upgrade authority', 'Programs', 'Upgrade time lock'],
      rows: [
        ['Single Ed25519 key', '1', 'none'],
        ['Squads v4 multisig', '37', 'none on 15; 1 hour on 1; 6 hours on 1; 12 hours on 11; 24 hours on 9'],
        ['Squads v3 multisig', '15', 'none (Squads v3 has no time lock)'],
        ['SPL Governance (DAO)', '2', "set by the DAO's voting rules (not decoded)"],
        ['PDA of another program', '6', '1 is a Coral multisig (6-of-13, no time lock); 5 have a controller inferred from transactions (see Limits)'],
        ['No authority (immutable)', '1', 'not applicable: it cannot be upgraded'],
        ['Total', '62', '22 with a time lock, 32 without, 7 not determined, 1 immutable'],
      ],
      numeric: [1],
    },
    {
      title: 'Protocols by their weakest program',
      head: ["Weakest program's upgrade authority", 'Protocols', 'Listed Solana TVL', 'Share'],
      rows: [
        ['Single Ed25519 key', '1', '$285.7M', '2.4%'],
        ['PDA of another program', '2', '$892.6M', '7.5%'],
        ['Squads v3 multisig', '14', '$7.02B', '58.6%'],
        ['Squads v4 multisig', '8', '$3.78B', '31.6%'],
        ['SPL Governance (DAO)', '0', '$0', '0%'],
        ['No authority (immutable)', '0', '$0', '0%'],
        ['Total', '25', '$11.97B', ''],
      ],
      numeric: [1, 2, 3],
    },
    {
      title: 'Protocols by upgrade time lock across all their upgradeable programs',
      head: ['Time lock', 'Protocols', 'Listed Solana TVL'],
      rows: [
        ['At least one program can be upgraded with no time lock', '18', '$9.26B'],
        ['Every upgradeable program has a time lock (6 to 24 hours)', '6', '$2.45B'],
        ['Not determined (controller inferred)', '1', '$265.4M'],
      ],
      numeric: [1, 2],
    },
    {
      title: TOKEN_TABLE,
      head: ['Authority', 'Mint authority: tokens', 'Value', 'Freeze authority: tokens', 'Value'],
      rows: [
        ['No authority (unset or revoked)', '5', '$7.74B', '13', '$11.25B'],
        ['Single Ed25519 key', '2', '$1.35B', '5', '$3.80B'],
        ['SPL Token multisig', '5', '$15.08B', '2', '$12.63B'],
        ['Squads v4 multisig', '1', '$930.2M', '1', '$930.2M'],
        ['PDA of another program', '9', '$4.28B', '1', '$768.7M'],
        ['Total', '22', '$29.38B', '22', '$29.38B'],
      ],
      numeric: [1, 2, 3, 4],
    },
    {
      title: 'Multisigs by type, threshold and time lock',
      head: ['Type', 'Count', 'Thresholds (m-of-n)', 'Time lock'],
      rows: [
        ['Squads v4', '21', '3-of-4 (2), 3-of-5 (3), 3-of-7, 4-of-6 (2), 4-of-7 (3), 4-of-8, 4-of-9, 4-of-10, 4-of-13, 5-of-7 (2), 5-of-9, 5-of-10 (2), 6-of-10', 'none on 9; 1 hour on 1; 6 hours on 1; 12 hours on 3; 24 hours on 7'],
        ['Squads v3', '4', '4-of-7 (2), 6-of-10, 6-of-11', 'none (not supported in v3)'],
        ['Coral (Serum) multisig', '1', '6-of-13', 'none (not part of its design)'],
        ['SPL Token multisig', '6', '1-of-4, 1-of-5 (2), 2-of-3, 2-of-4 (2)', 'none (not part of its design)'],
      ],
      numeric: [1],
    },
  ],
};
