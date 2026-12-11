import type { ChangeOp, OpCounts } from '@factotum/core';
import { Minus, PencilLine, Plus } from 'lucide-react';

export const OP_LABEL: Record<ChangeOp, string> = { add: 'Added', remove: 'Removed', modify: 'Modified' };
const ICON = { add: Plus, remove: Minus, modify: PencilLine } as const;

export function OpIcon({ op, size = 14 }: { op: ChangeOp; size?: number }) {
  const I = ICON[op];
  return (
    <span className="fx-op-icon" data-op={op} title={OP_LABEL[op]}>
      <I size={size} aria-hidden />
      <span className="fx-visually-hidden">{OP_LABEL[op]}</span>
    </span>
  );
}

/**
 * Compact +n −n ~n badges. Icon + number, never color alone. With `onToggle` they become a filter:
 * each badge is a toggle button; a hidden type shows as a muted (unread-style) badge.
 */
export function OpBadges({
  counts,
  active,
  onToggle,
}: {
  counts: OpCounts;
  /** Types currently shown (filter mode). */
  active?: ReadonlySet<ChangeOp>;
  onToggle?: (op: ChangeOp) => void;
}) {
  if (!counts.add && !counts.remove && !counts.modify) return null;
  return (
    <span className={onToggle ? 'fx-tree-badges fx-op-filter' : 'fx-tree-badges'} role={onToggle ? 'group' : undefined} aria-label={onToggle ? 'Show change types' : undefined}>
      {(['add', 'remove', 'modify'] as const).map((op) => {
        if (!counts[op]) return null;
        const I = ICON[op];
        const label = `${counts[op]} ${OP_LABEL[op].toLowerCase()}`;
        const body = (
          <>
            <I size={onToggle ? 12 : 10} aria-hidden />
            {counts[op]}
            <span className="fx-visually-hidden"> {OP_LABEL[op].toLowerCase()}</span>
          </>
        );
        if (!onToggle) {
          return (
            <span key={op} data-op={op} title={label}>
              {body}
            </span>
          );
        }
        const on = active?.has(op) ?? true;
        return (
          <button
            key={op}
            type="button"
            data-op={op}
            aria-pressed={on}
            title={`${label}. Click to ${on ? 'hide' : 'show'} ${OP_LABEL[op].toLowerCase()} changes.`}
            onClick={() => onToggle(op)}
          >
            {body}
          </button>
        );
      })}
    </span>
  );
}
