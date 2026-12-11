import { GitCommitHorizontal, History } from 'lucide-react';
import { shortSha } from '../lib/format';

/**
 * Revision chip. `at` (the revision being viewed) wears the teal series color;
 * `base` (the comparison baseline) wears the purple accent. Icon + label, never color alone.
 */
export function RevChip({ sha, role, label }: { sha?: string | null; role: 'at' | 'base'; label?: string }) {
  const Icon = role === 'at' ? GitCommitHorizontal : History;
  const name = label ?? (role === 'at' ? 'Current' : 'Previous');
  return (
    <span className="fx-rev" data-role={role} title={`${name}: ${sha ?? 'none'}`}>
      <Icon size={12} aria-hidden />
      <span className="fx-visually-hidden">{name} </span>
      {shortSha(sha)}
    </span>
  );
}
