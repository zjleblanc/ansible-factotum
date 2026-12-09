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

/** Compact +n −n ~n badges. Icon + number, never color alone. */
export function OpBadges({ counts }: { counts: OpCounts }) {
  if (!counts.add && !counts.remove && !counts.modify) return null;
  return (
    <span className="fx-tree-badges">
      {(['add', 'remove', 'modify'] as const).map((op) => {
        if (!counts[op]) return null;
        const I = ICON[op];
        return (
          <span key={op} data-op={op} title={`${counts[op]} ${OP_LABEL[op].toLowerCase()}`}>
            <I size={10} aria-hidden />
            {counts[op]}
            <span className="fx-visually-hidden"> {OP_LABEL[op].toLowerCase()}</span>
          </span>
        );
      })}
    </span>
  );
}
