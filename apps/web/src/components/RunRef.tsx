import type { ScopeRef } from '@factotum/core';
import { Workflow } from 'lucide-react';
import { Link } from 'react-router';
import { fullDateTime, parseRunId, runLabel, shortDateTime } from '../lib/format';
import { useLinks } from '../lib/scope';

/**
 * Human-readable run reference: "Job #19378 · Dec 8, 4:29 PM". The raw run id and full
 * timestamp stay available on hover (title) for traceability back to AAP. Runs are
 * addressed within their Organization/Inventory, so linking needs `scope`.
 */
export function RunRef({
  runId,
  ts,
  scope,
  showDate = true,
}: {
  runId?: string | null;
  ts?: string | null;
  scope?: ScopeRef;
  showDate?: boolean;
}) {
  const links = useLinks();
  const { collectedAt, raw } = parseRunId(runId);
  const when = collectedAt ?? (ts ? new Date(ts) : null);
  const title = [raw && `Run ${raw}`, when && fullDateTime(when)].filter(Boolean).join('\n');
  const body = (
    <>
      <Workflow size={12} aria-hidden style={{ flex: 'none' }} />
      <span>{runLabel(runId)}</span>
      {showDate && when && <span className="fx-subtle">· {shortDateTime(when)}</span>}
    </>
  );
  return scope && runId ? (
    <Link to={links.run(scope, runId)} className="fx-icon-inline" title={title} viewTransition>
      {body}
    </Link>
  ) : (
    <span className="fx-icon-inline" title={title}>{body}</span>
  );
}
