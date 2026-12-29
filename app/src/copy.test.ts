import { describe, expect, it } from 'vitest';
import { clusterTag, deployment, KEYS, t, tOn, type Key } from './copy';
import { WATCH_BOT } from './lib/links';
import { RISK_WORDING, tokenFundingHits } from './riskWording';

// Every string that names a cluster, as the site showed it when both programs ran on devnet only.
const DEVNET: Partial<Record<Key, string>> = {
  liveCluster: 'Live · devnet',
  howVaultBody:
    'Keep devnet SOL behind LM-OTS hash-based signatures (RFC 8554, NIST SP 800-208). One 24-word phrase; a fresh one-time key signs each action in your browser, and your wallet only pays fees.',
  bridgeVaultLink: 'a vault behind post-quantum signatures, live on devnet',
  viewTx: 'View on Solana Explorer (devnet)',
  vaultStep2: 'Deposit devnet SOL from your wallet.',
  needWalletToCreate: "Connect a devnet wallet first. It pays the vault's rent and fees; it never holds the vault key.",
  confirmCreate: 'Create vault on devnet',
  noVaultFound: 'No vault exists for this phrase on devnet. Check the words, or create a new vault.',
  keyMismatch:
    'This phrase opens a vault whose current key does not match. Do not sign anything; check that you are on devnet and the words are in order.',
  vaultNotLoaded: 'The vault could not be read from devnet yet. Public RPC nodes can lag a few seconds behind.',
  connectFirst: 'Connect a devnet wallet first. It pays the network fees.',
  stepConfirm: 'Confirming on devnet',
  createdOk: 'Vault created on devnet. Next: deposit some devnet SOL.',
  canaryLoading: 'Reading the canary on devnet…',
  canaryRpcError: 'Could not reach devnet to read the canary. Retrying every 30 seconds.',
  canaryNotInitialized: 'The bounty program is live on devnet, but the canary has not been initialized yet.',
  canaryNotDeployed: 'The bounty program was not found on devnet.',
  canaryInitOk: 'Canary initialized on devnet.',
};

const SLOT = /\{(cluster|sol|wallet|tag)\}/;

describe('copy with both programs on devnet (the default)', () => {
  it('keeps every cluster sentence exactly as before', () => {
    for (const [key, text] of Object.entries(DEVNET)) expect(tOn('devnet', key as Key), key).toBe(text);
    expect(clusterTag('devnet')).toBe('Devnet');
  });

  it('keeps the sentences about both programs exactly as before', () => {
    expect(deployment('devnet', 'devnet')).toEqual({
      heroLive: 'Live: Scan on mainnet · Vault and Bounty on devnet',
      walletsTitle: 'Devnet wallets',
      walletsHint: 'Only needed for the devnet Vault and Bounty. Scanning works without a wallet.',
      howBountyBody:
        'A SOL bounty sits behind an Ed25519 key nobody holds. Claiming it flips a public flag; vaults read it and close their classical wallet path.',
      canarySectionSub:
        'A SOL bounty sits behind an Ed25519 key that nobody holds the private key for. Only someone who can break elliptic-curve keys can claim it, and claiming it flips a public flag that vaults, and any Solana program, can read.',
      vaultCanary: '',
      limit4:
        'Both programs run on devnet, are unaudited, and can still be upgraded by a classical (Ed25519) deployer key. Never use real funds.',
      programsTitle: 'Programs · devnet',
      footerBar: 'Unaudited research code · devnet only · never send real funds',
    });
  });
});

describe('scan copy', () => {
  const BADGES: Key[] = [
    'vExposed', 'vNoAuthority', 'vNoCriticalAuthority', 'vImmutable', 'authExposed', 'authMultisigExposed', 'authNone',
    'ctlSingleKey', 'ctlMultisig', 'ctlRevoked', 'ctlNotIdentified', 'authNotRead',
    'authV4', 'authV4Locked', 'authV3', 'authCoral', 'authDao', 'authStakePool',
  ];

  it('calls an Ed25519 key quantum-exposed, never bare "Exposed", and calls nothing safe', () => {
    expect(t('vExposed')).toBe('Quantum-exposed');
    expect(t('authExposed')).toBe('Ed25519 key · quantum-exposed');
    expect(t('authMultisigExposed', { m: 2, n: 4 })).toBe('2-of-4 multisig · quantum-exposed signers');
    for (const key of BADGES) expect(t(key, { m: 2, n: 4 }), key).not.toMatch(/safe|^exposed$|\{\w+\}/i);
  });

  it('names each kind of controller in its badge, with its threshold', () => {
    expect(t('authV4', { m: 5, n: 10 })).toBe('Squads v4 · 5-of-10');
    expect(t('authV4Locked', { m: 5, n: 10 })).toBe('Squads v4 · time-locked 5-of-10');
    expect(t('authV3', { m: 4, n: 6 })).toBe('Squads v3 · 4-of-6');
    expect(t('authCoral', { m: 6, n: 13 })).toBe('Coral · 6-of-13');
    expect(t('authDao')).toBe('DAO · SPL Governance');
    expect(t('authStakePool')).toBe('Stake pool program');
  });

  it('says quantum-exposed keys are not exploitable today', () => {
    for (const key of ['todayKey', 'todayMultisig'] as Key[]) {
      expect(t(key, { bits: 15, target: 256 }), key).toMatch(/^Not exploitable today: .* 15 bits; Ed25519 keys have 256\.$/);
    }
  });

  it('claims only the authorities the scan reads', () => {
    for (const key of ['howScanBody', 'roadScanBody', 'scanningCaption', 'accountBody', 'evmContractBody'] as Key[]) {
      expect(t(key), key).not.toMatch(/which keys control|who controls|safety depends|what to check/i);
    }
    for (const key of ['howScanBody', 'roadScanBody'] as Key[]) expect(t(key), key).toMatch(/not read/);
    expect(t('notChecked')).toBe('Not checked: admin, config, pause or fee keys stored in program state. This card shows only who can upgrade the code.');
    expect(t('evmNativeNote')).toMatch(/^Basic check: /);
  });

  it('says Qanary sells no token, with no mint, market, price or funding claim', () => {
    expect(t('tokenNote')).toBe(
      'Qanary does not sell a token. Holding any token that uses the Qanary name, $QANARY included, gives no claim on Qanary, its code or any revenue.',
    );
    expect(t('tokenNote')).not.toMatch(/pump|solscan|price|invest|official|creator|bounty|audit|fund/i);
    for (const key of ['tokenFooterTitle', 'tokenLabel', 'tokenOnly', 'tokenDisclaimer']) expect(KEYS as string[]).not.toContain(key);
    for (const key of KEYS.filter((k) => k !== 'tokenNote')) expect(t(key), key).not.toMatch(/\$QANARY|creator fee|token sale/i);
    // In any wording: no key has a sentence with a token and a funding phrase together (tokenNote included).
    for (const key of KEYS) expect(tokenFundingHits(t(key)), key).toEqual([]);
  });

  it('states the cited plans as their sources do: Falcon under evaluation in April 2026, the timeline of 17 December 2026 with its date, never that Falcon was picked', () => {
    expect(t('pqPlan')).toMatch(/Falcon, a post-quantum signature scheme, under evaluation/);
    expect(t('helpSolPlan')).toMatch(/The Solana Foundation's timeline \(17 December 2026\) plans .* post-quantum signatures on mainnet in February 2027\./);
    for (const key of KEYS) expect(t(key), key).not.toMatch(/picked Falcon|Falcon (was|has been) (picked|chosen|selected)/i);
  });

  it('calls the monitor Qanary Watch, a closed beta in which a chat follows nothing before it has access', () => {
    expect(t('roadWatchTitle')).toBe('Qanary Watch');
    expect(t('roadWatchBody')).toMatch(/It runs as a closed beta: a team asks the bot for access\.$/);
    expect(t('phaseBeta')).toBe('Closed beta');
    expect(t('botStatus')).toBe('Closed beta');
    expect(t('listEyebrow')).toMatch(/closed beta$/);
    expect(t('botStep1Body')).toMatch(/Until then the bot follows nothing for you\.$/);
    // Nothing may say that anyone can use the bot, or that the list on the page sends alerts.
    for (const key of KEYS.filter((k) => /^(road|phase|funding|list|bot)/.test(k))) expect(t(key), key).not.toMatch(/open beta|public beta|free for everyone|anyone can use|we will alert|get alerts/i);
    expect(t('listNote')).toContain('It sends no alerts.');
    // The site links the bot: the texts above then have to say that a chat needs access.
    expect(WATCH_BOT).toBe('QanaryWatchBot');
  });
});

describe('roadmap and funding copy', () => {
  it('offers no paid tier and names no price', () => {
    expect(KEYS.filter((k) => /^(tier|pricing|modelSub[A-Z]|modelPublic|modelHonest|phase(ComingSoon|Planned|AfterAudit))/.test(k))).toEqual([]);
    for (const key of KEYS) {
      expect(t(key), key).not.toMatch(/subscription|usage-based|per report|pricing|free tier|advisory fee|revenue (would|is planned|tops up)|tops up the bounty/i);
    }
  });

  it('promises no date beyond release 1.1', () => {
    for (const key of KEYS.filter((k) => /^(road|funding|model|phase)/.test(k))) {
      expect(t(key), key).not.toMatch(/\b20(2[7-9]|[3-9]\d)\b|coming soon|\bsoon\b|\bnext\b/i);
    }
  });
});

describe('Solana result copy (Scan v2)', () => {
  const V2_PREFIX = /^(axis|ctl|q[A-Z]|ev[A-Z]|act|prio|val[A-Z]|lockup|cov|tl[A-Z]|nid[A-Z]|kind[A-Z])/;
  const SOURCE: Key[] = ['srcSolana', 'srcSlot', 'srcSlots', 'srcRpc', 'srcPrices', 'srcHoldings', 'srcBalances', 'srcTransaction', 'srcTransactions'];
  const V2_KEYS: Key[] = [
    ...KEYS.filter((k) => V2_PREFIX.test(k)),
    'authNotRead', 'setsVerdict', 'custodyNotChecked', 'codeCheckBound', 'scanMint', 'tokenFrozen', 'scanningControllers', ...SOURCE,
  ];
  const VARS = {
    m: 2, n: 3, k: 2, row: 'Mint authority', label: 'x', level: 'not identified', amount: '1', usd: '$1', date: 'd', epoch: '1', current: '1',
    slot: '1', min: '1', max: '2', host: 'h',
    index: 0, kinds: 'x', duration: '24 h', sig: 'ab…cd', time: 't', calls: 12, seconds: 6, read: 4096, scheme: 'ML-DSA-44',
  };

  it('names the control axis in the header (R53)', () => {
    expect(t('ctlSingleKey')).toBe('Single-key controlled');
    expect(t('ctlMultisig', { m: 2, n: 3 })).toBe('2-of-3 multisig');
    expect(t('ctlTimeLocked', { m: 3, n: 5 })).toBe('Time-locked 3-of-5 multisig');
    expect(t('ctlDao')).toBe('DAO-controlled');
    expect(t('vProgramControlled')).toBe('Program-controlled');
    expect(t('ctlRevoked')).toBe('Authority revoked or never set');
    expect(t('vImmutable')).toBe('No upgrade key'); // R53 "code immutable": a feature gate can still replace a program (676064d)
    expect(t('vImmutable')).not.toMatch(/immutable/i);
    expect(t('ctlNotIdentified')).toBe('Not identified');
  });

  it('says that whoever can upgrade the code can replace its checks (X1-1)', () => {
    expect(t('codeCheckBound')).toBe('Whoever can upgrade the code can also replace every check it makes, post-quantum signature checks included.');
  });

  it('says key custody is not visible on-chain (X2-1)', () => {
    expect(t('custodyNotChecked')).toMatch(/^Not visible on-chain: /);
  });

  it('keeps a multisig of Ed25519 keys quantum-exposed in every action line (R55, R57)', () => {
    expect(t('actMultisig')).toContain('A multisig of Ed25519 keys is not post-quantum');
    expect(t('actThreshold')).toContain('quantum-exposed');
    expect(t('actMigrationOrder')).toBe(
      'Write down every key that controls this, starting with the ones on this scan, and the order you would move them in once Solana supports post-quantum accounts.',
    );
  });

  it('uses the four evidence words of the authority engine', () => {
    expect([t('evVerified'), t('evInferred'), t('evNotIdentified'), t('evNotRead')]).toEqual(['verified on-chain', 'inferred from history', 'not identified', 'not read']);
    expect(t('evController', { level: 'not identified' })).toBe('controller not identified');
  });

  it('states the time lock and the controller gaps in their exact words', () => {
    expect(t('tlWaits', { duration: '24 h' })).toBe('An approved transaction waits 24 h before it can run.');
    expect(t('nidV4Multisig')).toMatch(/^This address is a Squads v4 multisig account, not one of its vaults/);
    expect(t('nidV3Multisig')).toMatch(/^This address is a Squads v3 multisig account\. The Squads v3 program signs as it \(authority 0\) only to run the multisig's own instructions/);
    expect(t('nidFrom', { date: '2026-11-14 12:58 UTC' })).toBe(
      'Controller not identified: this RPC serves transactions from 2026-11-14 12:58 UTC on, and none of them lists this address.',
    );
    expect(t('actController')).toBe(
      'Find out which multisig or program controls each program-derived address here whose controller is not identified, and check its signers and threshold.',
    );
  });

  it('builds a source line that can carry no URL path, query or key', () => {
    expect(t('srcSolana')).toBe('Read-only · Solana mainnet');
    for (const key of SOURCE) {
      expect(t(key), key).not.toMatch(/\?|api-key|\//);
    }
  });

  it('states facts only: no risk words, scores, rankings or post-quantum claims, and no unfilled slot', () => {
    expect(V2_KEYS.length).toBeGreaterThan(150);
    for (const key of V2_KEYS) {
      const text = t(key);
      expect(text, key).not.toMatch(/danger|unsafe|risk|vulnerab|critical|\bsafe|secure|score|rank/i);
      expect(text, key).not.toMatch(/post-quantum[- ]controlled|quantum[- ](safe|proof|resistant)/i);
      expect(text, key).not.toContain('exploitable');
      expect(t(key, VARS), key).not.toMatch(/\{\w+\}/);
    }
  });

  it('says what was read about a native post-quantum key, and that an address off the curve has no Ed25519 key', () => {
    expect(t('qPqKey')).toBe('One native post-quantum key signs for it. Scan derived the address from the public key in a transaction that key signed.');
    expect(t('ctlrPqKey', { scheme: 'ML-DSA-44' })).toBe('A native post-quantum key (ML-DSA-44) signs as this address.');
    // Off the curve there can be a post-quantum key, so no line says that there is no private key at all. A DAO's address is
    // read as the governance program's own account or treasury, so there it holds.
    for (const key of V2_KEYS.filter((k) => k !== 'qDao')) expect(t(key), key).not.toMatch(/no private key/i);
    for (const key of ['vPda', 'walletPdaBody', 'upgradePda', 'qPda', 'qOwnerPda', 'qMultisigPda'] as const) expect(t(key), key).toMatch(/no Ed25519 (private )?key/i);
  });

  it('drops the claims no read supports from the changed lines', () => {
    expect(t('walletPdaBody')).not.toMatch(/safety/);
    expect(t('upgradePda')).not.toMatch(/usually/);
    expect(t('tokenAccountBody')).toMatch(/a delegate only up to its allowance/);
  });
});

describe('vault copy', () => {
  it('names the one-time key whose record cannot be read, and calls nothing safe', () => {
    const text = t('pendingUnreadable', { n: 7 });
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text).toMatch(/^This browser's record of what one-time key #7 signed cannot be read, .* with key #7, wait for it to land\.$/);
    expect(text).not.toMatch(/safe/i);
  });
});

describe('copy on mainnet', () => {
  it('fills every slot and never says devnet', () => {
    for (const key of Object.keys(DEVNET) as Key[]) {
      const text = tOn('mainnet', key);
      expect(text, key).not.toMatch(SLOT);
      expect(text, key).not.toMatch(/devnet/i);
    }
    expect(tOn('mainnet', 'createdOk')).toBe('Vault created on mainnet. Next: deposit some SOL.');
    expect(tOn('mainnet', 'connectFirst')).toBe('Connect a wallet first. It pays the network fees.');
  });

  it('names where each program runs when the canary is on mainnet and the vault on devnet', () => {
    const d = deployment('mainnet', 'devnet');
    expect(d.heroLive).toBe('Live: Scan and Bounty on mainnet · Vault on devnet');
    expect(d.walletsHint).toBe('Only needed for the Vault (devnet) and the Bounty (mainnet). Scanning works without a wallet.');
    expect(d.limit4).toBe(
      'The Bounty runs on mainnet and the Vault on devnet only. Both are unaudited and can still be upgraded by a classical (Ed25519) deployer key. On mainnet, use only amounts you can afford to lose; on devnet, never use real funds.',
    );
    expect(d.programsTitle).toBe('Programs');
    expect(d.footerBar).toBe('Unaudited research code · Bounty on mainnet · Vault on devnet only · use only amounts you can afford to lose');
    expect(d.vaultCanary).toBe('This vault follows the canary on devnet, not the one on the Bounty page.');
    // The devnet vault does not read the mainnet canary, so no sentence may say vaults read the Bounty's flag.
    expect(d.howBountyBody).toBe(
      'A SOL bounty sits behind an Ed25519 key nobody holds. Claiming it flips a public flag that any program on mainnet can read. The Vault follows the canary on devnet.',
    );
    expect(d.canarySectionSub).toMatch(/a public flag that any program on mainnet can read\. Qanary Vault follows the canary on devnet\.$/);
    for (const text of [d.howBountyBody, d.canarySectionSub]) expect(text).not.toMatch(/vaults/);
  });

  it('warns about real SOL on the mainnet Bounty and says which network to sign on', () => {
    expect(t('canaryMainnetBody')).toMatch(/^The bounty pool and the honeypot hold real mainnet SOL\. As deployed, the program has no withdraw/);
    expect(t('canaryMainnetBody')).toMatch(/until its upgrades are frozen, its deployer key could change the code that guards the pool/);
    expect(t('canaryMainnetBody')).toMatch(/Set your wallet's network to mainnet before you sign\.$/);
  });

  it('keeps devnet out of the vault banner when only the vault is on mainnet', () => {
    const d = deployment('devnet', 'mainnet');
    expect(d.vaultCanary).toBe('This vault follows the canary on mainnet, not the one on the Bounty page.');
    expect(`${t('mainnetBanner')} ${d.vaultCanary}`).not.toMatch(/devnet/i);
    expect(d.footerBar).toBe('Unaudited research code · Vault on mainnet · Bounty on devnet only · use only amounts you can afford to lose');
  });

  it('drops devnet wording entirely when both programs run on mainnet', () => {
    expect(deployment('mainnet', 'mainnet').vaultCanary).toBe('');
    for (const text of Object.values(deployment('mainnet', 'mainnet'))) {
      expect(text).not.toMatch(/devnet/i);
      expect(text).not.toMatch(SLOT);
    }
    expect(deployment('mainnet', 'mainnet').heroLive).toBe('Live: Scan, Vault and Bounty on mainnet');
    expect(deployment('devnet', 'mainnet').heroLive).toBe('Live: Scan and Vault on mainnet · Bounty on devnet');
  });

  it('fills every slot in every combination', () => {
    for (const canary of ['devnet', 'mainnet'] as const) {
      for (const vault of ['devnet', 'mainnet'] as const) {
        for (const [key, text] of Object.entries(deployment(canary, vault))) expect(text, `${canary}/${vault} ${key}`).not.toMatch(/\{\w+\}/);
      }
    }
  });
});

describe('the whole site copy', () => {
  it('has no risk label, score, rating or "vulnerable" in any key', () => {
    for (const key of KEYS) for (const re of RISK_WORDING) expect(t(key), `${key} ${re}`).not.toMatch(re);
  });
});
