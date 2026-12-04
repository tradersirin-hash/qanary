// Fails when text that Watch can send, or watch/README.md, rates what it describes, makes a claim Watch does not
// make, mentions machine-generated text, or holds an emoji. Watch states facts with their evidence level, nothing
// more. It checks every string and template literal in watch/src (code and comments aside), the strings of the
// engine's evidence.mjs (its key facts appear in alerts), and the whole of watch/README.md when it exists.
// Usage: node scripts/check-text.mjs   (exit 1 with one line per problem)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource } from './js-source.mjs';

const WATCH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(WATCH, '..');

/** Words and phrases Watch never uses. Most match as word starts, so "risky" and "safety" count but "asterisk"
 *  does not; "first" and "only" match as whole words, so a hyphenated "read-only" needs the allowlist below. */
export const BANNED = [
  /\b(?:risk|safe|unsafe|secure|insecure|danger|critical|weak|strong|vulnerab|exposed|warning|alarm|threat|urgent|broken|compromis|attack|real-time|realtime)/i,
  /\b(?:first|only)\b/i,
  /\bAI\b/,
  /artificial intelligence/i,
  /\bLLMs?\b/i,
];

/** Exact phrases that hold a banned word legitimately. The two runbook phrases belong to the ready-to-post draft
 *  that Watch sends the admin chat for a tripped or signed canary: docs/canary-runbook.md section 4 fixes that text,
 *  and the founder posts it by hand. messages.test.mjs checks the draft against the runbook. */
export const ALLOWED_PHRASES = [
  'read-only',
  'Treat Ed25519 keys as broken.',
  'move funds only with post-quantum signatures',
];

const EMOJI = /\p{Extended_Pictographic}|\u{FE0F}/u;

/** Problems in one piece of text, as strings prefixed with `where`. */
export function textProblems(where, text) {
  let rest = text;
  for (const phrase of ALLOWED_PHRASES) rest = rest.split(phrase).join(' ');
  const problems = [];
  for (const pattern of BANNED) {
    const m = rest.match(pattern);
    if (m) problems.push(`${where}: "${m[0]}" in "${text.slice(0, 120)}"`);
  }
  const e = rest.match(EMOJI);
  if (e) problems.push(`${where}: an emoji (U+${e[0].codePointAt(0).toString(16).toUpperCase()})`);
  return problems;
}

/** Problems in the string literals of a module. */
export function moduleTextProblems(file, source) {
  return scanSource(source).strings.flatMap((s) => textProblems(`${file}:${s.line}`, s.value));
}

function modules(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return modules(path);
    return entry.name.endsWith('.mjs') ? [path] : [];
  });
}

export function checkText() {
  const name = (f) => relative(REPO, f).split(sep).join('/');
  const files = [...modules(join(WATCH, 'src')), join(REPO, 'app', 'src', 'lib', 'authority', 'evidence.mjs')];
  const problems = files.flatMap((f) => moduleTextProblems(name(f), readFileSync(f, 'utf8')));
  const readme = join(WATCH, 'README.md');
  if (existsSync(readme)) {
    readFileSync(readme, 'utf8').split('\n').forEach((line, k) => problems.push(...textProblems(`watch/README.md:${k + 1}`, line)));
  }
  return { problems, files: files.length + (existsSync(readme) ? 1 : 0) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems, files } = checkText();
  if (problems.length) {
    for (const p of problems) console.error(p);
    console.error(`check-text: ${problems.length} problem(s) in ${files} file(s)`);
    process.exit(1);
  }
  console.log(`check-text: ${files} file(s) state facts only`);
}
