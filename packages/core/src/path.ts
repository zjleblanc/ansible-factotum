/**
 * Canonical fact paths.
 *
 * A path is a list of *tokens*. Each token is already in its canonical string
 * form so tokens can be used directly as tree keys:
 *
 *   plain key        facts          (matches IDENT)
 *   quoted key       ["NetworkManager.service"]
 *   identity item    [mount="/boot"]   or composite [arch="amd64",version="1.2"]
 *   set member       [="192.168.0.10"]
 *   positional item  [3]
 *
 * Rendered path string: tokens joined, with `.` before plain keys (except the
 * first), e.g. `facts.mounts[mount="/boot"].size_total`.
 */

const IDENT = /^[A-Za-z_][A-Za-z0-9_\-]*$/;

export type Token = string;

export function keyToken(key: string): Token {
  return IDENT.test(key) ? key : `[${JSON.stringify(key)}]`;
}

export function identityToken(fields: readonly string[], values: readonly unknown[]): Token {
  const parts = fields.map((f, i) => `${f}=${JSON.stringify(scalarString(values[i]))}`);
  return `[${parts.join(',')}]`;
}

export function setToken(value: unknown): Token {
  return `[=${JSON.stringify(scalarString(value))}]`;
}

export function indexToken(i: number): Token {
  return `[${i}]`;
}

function scalarString(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  return typeof v === 'string' ? v : JSON.stringify(v);
}

export function isBracket(token: Token): boolean {
  return token.startsWith('[');
}

export type TokenKind = 'key' | 'identity' | 'set' | 'index';

export function tokenKind(token: Token): TokenKind {
  if (!isBracket(token)) return 'key';
  if (token.startsWith('["')) return 'key';
  if (token.startsWith('[=')) return 'set';
  if (/^\[\d+\]$/.test(token)) return 'index';
  return 'identity';
}

/** Human label for a token (unquoted key / identity values). */
export function tokenLabel(token: Token): string {
  switch (tokenKind(token)) {
    case 'key':
      return isBracket(token) ? (JSON.parse(token.slice(1, -1)) as string) : token;
    case 'set':
      return JSON.parse(token.slice(2, -1)) as string;
    case 'index':
      return token;
    case 'identity': {
      const inner = token.slice(1, -1);
      return splitTopLevel(inner)
        .map((p) => {
          const eq = p.indexOf('=');
          return JSON.parse(p.slice(eq + 1)) as string;
        })
        .join(' · ');
    }
  }
}

export function pathToString(tokens: readonly Token[]): string {
  let out = '';
  tokens.forEach((t, i) => {
    if (isBracket(t)) out += t;
    else out += i === 0 ? t : `.${t}`;
  });
  return out;
}

/** Parse a rendered path string back into tokens. Throws on malformed input. */
export function parsePath(path: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = path.length;
  while (i < n) {
    const ch = path[i];
    if (ch === '.') {
      i++;
      continue;
    }
    if (ch === '[') {
      // scan to matching ']' honoring JSON string literals
      let j = i + 1;
      let inStr = false;
      while (j < n) {
        const c = path[j];
        if (inStr) {
          if (c === '\\') j++;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === ']') break;
        j++;
      }
      if (j >= n) throw new Error(`Unterminated bracket in path: ${path}`);
      tokens.push(path.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < n && path[j] !== '.' && path[j] !== '[') j++;
    tokens.push(path.slice(i, j));
    i = j;
  }
  return tokens;
}

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let inStr = false;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === ',') {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

/**
 * Schema path: the path with all list-item tokens replaced by `[]` and, under
 * map-of-records roots (packages/services), the record key replaced by `*`.
 * Used for rule matching and categorisation.
 */
export function schemaPath(tokens: readonly Token[]): string[] {
  return tokens.map((t) => (tokenKind(t) === 'key' ? tokenLabel(t) : '[]'));
}
