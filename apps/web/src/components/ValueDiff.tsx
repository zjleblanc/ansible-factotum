import { diffWordsWithSpace } from 'diff';
import { formatValue } from '../lib/format';

/** Old → new value. Strings of similar shape get a word-level inline diff. */
export function ValueDiff({ old, next, op }: { old?: unknown; next?: unknown; op: 'add' | 'remove' | 'modify' }) {
  if (op === 'add') return <span className="fx-new">{formatValue(next)}</span>;
  if (op === 'remove') return <span className="fx-old">{formatValue(old)}</span>;
  const a = formatValue(old);
  const b = formatValue(next);
  if (typeof old === 'string' && typeof next === 'string' && a.length > 24 && b.length > 24) {
    const parts = diffWordsWithSpace(a, b);
    return (
      <span>
        {parts.map((p, i) =>
          p.added ? (
            <ins key={i} className="fx-wd-add">{p.value}</ins>
          ) : p.removed ? (
            <del key={i} className="fx-wd-del">{p.value}</del>
          ) : (
            <span key={i}>{p.value}</span>
          ),
        )}
      </span>
    );
  }
  return (
    <>
      <span className="fx-old">{a}</span>
      <span className="fx-new">{b}</span>
    </>
  );
}
