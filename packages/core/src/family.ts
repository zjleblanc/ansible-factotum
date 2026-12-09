import { categorize, type Category } from './categories.js';
import { isBracket, parsePath, pathToString, tokenKind, tokenLabel, type Token } from './path.js';

/**
 * A fact family groups leaf paths that drift for the same reason, so one noisy
 * list (pod mounts, veth interfaces, link-local addresses) reads as one row:
 *
 *   facts.mounts[mount="/a"].inode_total, facts.mounts[mount="/b"].inode_total
 *     → facts.mounts[*].inode_total   (members: "/a", "/b")
 *   facts.f40a8fb2bc291d8.active, facts["0b19cf6a3fd5990"].mtu
 *     → facts.<interface>             (members: the interface names)
 *   packages.openssl.version → packages.openssl
 */
export interface FactFamily {
  key: string;
  /** The member this path belongs to within the family (list item, interface), if any. */
  member?: string;
}

const MAX_KEYS = 3;

export function factFamily(path: string, category: Category): FactFamily {
  let tokens: Token[];
  try {
    tokens = parsePath(path);
  } catch {
    return { key: path };
  }
  const root = tokens[0];
  if ((root === 'packages' || root === 'services') && tokens.length > 1) {
    return { key: pathToString(tokens.slice(0, 2)) };
  }
  // Interfaces are top-level fact keys named after the (often ephemeral) device.
  if (root === 'facts' && tokens.length > 1 && category === 'network' && categorize(tokens) !== 'network') {
    return { key: 'facts.<interface>', member: tokenLabel(tokens[1]) };
  }
  const out: string[] = [];
  let keys = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isBracket(t) && tokenKind(t) !== 'key') {
      // First list item: wildcard it and keep the attribute that changed, then stop.
      out.push('[*]');
      const next = tokens[i + 1];
      if (next && !(isBracket(next) && tokenKind(next) !== 'key')) out.push(next.startsWith('[') ? next : `.${next}`);
      return { key: out.join(''), member: tokenLabel(t) };
    }
    if (keys === MAX_KEYS) break;
    out.push(i === 0 ? t : isBracket(t) ? t : `.${t}`);
    keys++;
  }
  return { key: out.join('') };
}
