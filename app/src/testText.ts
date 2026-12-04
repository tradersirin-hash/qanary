/** The visible text of rendered markup: tags removed, entities decoded (as SolanaResult.test.tsx does). */
export const textOf = (html: string) =>
  html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** The same with a space for every tag, for whole-word checks. */
export const wordsOf = (html: string) => textOf(html.replace(/<[^>]+>/g, ' '));
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
