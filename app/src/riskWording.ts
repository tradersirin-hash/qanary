/** Wording Qanary never publishes about a program, token or protocol: risk labels, scores, ratings and grades, and
 *  calling something vulnerable or unsafe. copy.test.ts applies it to every copy key, docWording.test.ts to README.md,
 *  docs/scan.md and every census in docs/readiness/. A negation ("no score", "not exploitable") is allowed. It leaves
 *  "rank" and "risk" alone, because the census uses them for its token selection ("ranked by on-chain supply") and for a
 *  kind of protocol ("risk curators"). */
export const RISK_WORDING: readonly RegExp[] = [
  /\bat[- ]risk\b/i,
  /\b(high|low|medium|elevated|critical|severe|extreme)[- ]risk\b/i,
  /\brisk[- ](score|rating|level|grade|rank)/i,
  /\b(safety|security|readiness|quantum|trust)[- ](score|rating|grade|rank)/i,
  /\b(dangerous|unsafe|risky|insecure)\b/i,
  /\bvulnerab/i,
  /(?<!\bno |\bnot an? )\b(scores?|scored|scoring|ratings?|rated|grades?|graded)\b/i,
  /\branked (as )?(\d|[A-F]\b|high|low|poor|bad|weak)/i,
  /\b[A-F]-grade\b|\bgrade [A-F]\b/,
  /(?<!\bnot )\bexploitable\b/i,
  /\bquantum[- ](safe|resistant|secure)\b/i,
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
