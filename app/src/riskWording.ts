/** Wording Qanary never publishes about a program, token or protocol: risk labels, scores, ratings, grades and rankings,
 *  calling something vulnerable or unsafe, and calling anything quantum-proof. copy.test.ts applies it to every copy key,
 *  docWording.test.ts to README.md, docs/scan.md, docs/atlas.md, docs/pq-migration.md, docs/weekly.md, docs/developers/README.md and every census in docs/readiness/. A negation ("no
 *  score", "not exploitable", "does not make ... quantum-proof") is allowed.
 *
 *  It is narrower than the word list copy.test.ts applies to the Scan result keys (danger, risk, critical, safe, secure,
 *  score, rank, exploitable, quantum-proof, matched anywhere), because that list also matches ordinary prose in the docs:
 *  README.md lines 90 to 92 ("does not make ... quantum-proof", "exactly as safe as that key"), docs/scan.md lines 3,
 *  109, 210, 245, 359, 364 and 365 (among them "no score", "not exploitable today", "Critical" as a heading word) and the
 *  census lines 112, 113 and 142 ("risk curators", "Excluded before ranking"). So it leaves bare "risk" and "rank"
 *  alone, and a selection by supply or TVL is not a ranking of protocols or tokens. */
export const RISK_WORDING: readonly RegExp[] = [
  /\bat[- ]risk\b/i,
  /\b(high|low|medium|elevated|critical|severe|extreme)[- ]risk\b/i,
  /\brisk[- ](score|rating|level|grade|rank)/i,
  /\b(safety|security|readiness|quantum|trust)[- ](score|rating|grade|rank)/i,
  /\b(dangerous|unsafe|risky|riskier|riskiest|insecure)\b/i,
  /\bvulnerab/i,
  /(?<!\bno |\bnot an? )\b(scores?|scored|scoring|ratings?|rated|grades?|graded)\b/i,
  /\branked (as )?(\d|[A-F]\b|high|low|poor|bad|weak|first|last|worst|best|lowest|highest|top|bottom)/i,
  /\brank(s|ed|ing)? (the )?(protocols|programs|tokens|multisigs|wallets) by (?!(on-chain |circulating |total )?supply\b|(listed )?(Solana )?TVL\b)/i,
  /\b[A-F]-grade\b|\bgrade [A-F]\b/,
  /(?<!\bnot )\bexploitable\b/i,
  /\bquantum[- ](safe|resistant|secure)\b/i,
  /(?<!\b(does not|doesn't|cannot|can't|never|not) make\b[^.]*)\bquantum[- ]proof\b/i,
];

/** Each line of `text` that matches, as `line N: "match"`. */
export function riskWordingHits(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .flatMap((line, i) =>
      RISK_WORDING.flatMap((re) => {
        const m = line.match(re);
        return m ? [`line ${i + 1}: "${m[0]}"`] : [];
      }),
    );
}

// Qanary ties no token to its funding (founder decision, November 2026). A sentence that names a token and a funding
// phrase together does: "Token fees fund the bounty pool.", "Creator fees pay for an audit.". Plain "funds" (user funds,
// the funds a vault holds) and "revenue" on its own (the token note's "no claim on ... any revenue") are not funding.
const TOKEN_WORD = /\btokens?\b|\$QANARY\b|\bcreator fees?\b/i;
const FUNDING =
  /\b(fund(s|ed|ing)? (the |an? |its |our )?(bounty|audit|qanary|development|research|project|work|pool)|funded (by|from|with)|pays? for|paid for|tops? up|topped up|bounty pool|revenue share|share of (the |paid )?revenue|financ(e|es|ed|ing))\b/i;

/** Each sentence of `text` that ties a token to funding. */
export function tokenFundingHits(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => TOKEN_WORD.test(sentence) && FUNDING.test(sentence));
}
