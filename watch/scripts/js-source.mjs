// A small JavaScript scanner for check-imports.mjs and check-text.mjs. It splits a module into code, comments and
// string literals without a parser dependency: enough for the plain ESM that Watch and the authority engine use
// (template literals with nested expressions, regex literals after an operator or keyword).

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const ID_CHAR = /[\w$]/;

/**
 * Scans `source` and returns:
 * - code: the source with every comment and every string or template literal's text replaced by spaces (quotes,
 *   template expressions and line breaks kept), so identifier checks never see prose;
 * - strings: [{ value, line, kind }] for each quoted string ('quote') and each template literal ('template', its
 *   expressions shown as ${...}), with the line it starts on;
 * - specifiers: [{ value, line, dynamic }] for static imports, re-exports and import() calls.
 */
export function scanSource(source) {
  const out = source.split('');
  const strings = [];
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  const lineAt = (pos) => {
    let line = 1;
    for (let k = 0; k < pos; k++) if (source[k] === '\n') line++;
    return line;
  };

  let i = 0;
  let prev = ''; // last significant character outside comments and strings
  let prevWord = ''; // last identifier, when prev ends one
  const braces = []; // for each open template expression: its depth of nested braces
  const n = source.length;

  // Reads a template literal from just after the opening backtick (or a closing expression brace) to the next
  // backtick or `${`. Returns the position after it, and whether an expression opened.
  function readTemplate(start, parts) {
    let k = start;
    let text = '';
    while (k < n) {
      const c = source[k];
      if (c === '\\') {
        text += source.slice(k, k + 2);
        k += 2;
        continue;
      }
      if (c === '`') {
        blank(start, k);
        parts.push(text);
        return { end: k + 1, opened: false };
      }
      if (c === '$' && source[k + 1] === '{') {
        blank(start, k);
        parts.push(text);
        return { end: k + 2, opened: true };
      }
      text += c;
      k++;
    }
    blank(start, n);
    parts.push(text);
    return { end: n, opened: false };
  }

  const templates = []; // stack of { parts, line } for templates whose expressions are open

  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "'" || c === '"') {
      let k = i + 1;
      let value = '';
      while (k < n && source[k] !== c && source[k] !== '\n') {
        if (source[k] === '\\') {
          value += source.slice(k, k + 2);
          k += 2;
        } else value += source[k++];
      }
      blank(i + 1, k);
      strings.push({ value, line: lineAt(i), kind: 'quote', start: i });
      i = k + 1;
      prev = c;
      prevWord = '';
      continue;
    }
    if (c === '`') {
      const parts = [];
      const { end, opened } = readTemplate(i + 1, parts);
      if (opened) {
        templates.push({ parts, line: lineAt(i), start: i });
        braces.push(0);
      } else strings.push({ value: parts.join('${...}'), line: lineAt(i), kind: 'template', start: i });
      i = end;
      prev = opened ? '{' : '`';
      prevWord = '';
      continue;
    }
    if (c === '{' && braces.length) braces[braces.length - 1]++;
    if (c === '}' && braces.length) {
      if (braces[braces.length - 1] === 0) {
        braces.pop();
        const t = templates[templates.length - 1];
        const { end, opened } = readTemplate(i + 1, t.parts);
        if (opened) braces.push(0);
        else {
          templates.pop();
          strings.push({ value: t.parts.join('${...}'), line: t.line, kind: 'template', start: t.start });
        }
        i = end;
        prev = opened ? '{' : '`';
        prevWord = '';
        continue;
      }
      braces[braces.length - 1]--;
    }
    if (c === '/') {
      const regexAllowed = prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || KEYWORDS_BEFORE_REGEX.has(prevWord);
      if (regexAllowed) {
        let k = i + 1;
        let inClass = false;
        while (k < n && source[k] !== '\n') {
          const r = source[k];
          if (r === '\\') {
            k += 2;
            continue;
          }
          if (r === '[') inClass = true;
          else if (r === ']') inClass = false;
          else if (r === '/' && !inClass) break;
          k++;
        }
        blank(i + 1, k);
        k++;
        while (k < n && ID_CHAR.test(source[k])) k++;
        i = k;
        prev = '/';
        prevWord = '';
        continue;
      }
    }
    if (!/\s/.test(c)) {
      if (ID_CHAR.test(c)) {
        let k = i;
        while (k < n && ID_CHAR.test(source[k])) k++;
        prevWord = source.slice(i, k);
        prev = source[k - 1];
        i = k;
        continue;
      }
      prev = c;
      prevWord = '';
    }
    i++;
  }

  const code = out.join('');
  return { code, strings, specifiers: specifiersOf(code, strings) };
}

/** Import specifiers: a string that follows `from`, a bare `import` or `import(` in the code. */
function specifiersOf(code, strings) {
  const result = [];
  for (const s of strings) {
    if (s.kind !== 'quote') continue;
    const before = code.slice(Math.max(0, s.start - 40), s.start);
    if (/\bfrom\s*$/.test(before)) result.push({ value: s.value, line: s.line, dynamic: false });
    else if (/\bimport\s*\(\s*$/.test(before)) result.push({ value: s.value, line: s.line, dynamic: true });
    else if (/(^|[;\n])\s*import\s*$/.test(before)) result.push({ value: s.value, line: s.line, dynamic: false });
  }
  for (const s of strings) {
    if (s.kind !== 'template') continue;
    const before = code.slice(Math.max(0, s.start - 40), s.start);
    if (/\bimport\s*\(\s*$/.test(before)) result.push({ value: s.value, line: s.line, dynamic: true });
  }
  return result;
}
