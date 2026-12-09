import { Workflow } from 'lucide-react';
import { Link } from 'react-router';
import { fullDateTime, parseRunId, runLabel, shortDateTime } from '../lib/format';

/**
 * Human-readable run reference: "Job #19378 · Dec 8, 4:29 PM". The raw run id and full
 * timestamp stay available on hover (title) for traceability back to AAP.
 */
export function RunRef({ runId, ts, link = false, showDate = true }: { runId?: string | null; ts?: string | null; link?: boolean; showDate?: boolean }) {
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
  return link && runId ? (
    <Link to={`/runs/${encodeURIComponent(runId)}`} className="fx-icon-inline" title={title} viewTransition>
      {body}
    </Link>
  ) : (
    <span className="fx-icon-inline" title={title}>{body}</span>
  );
}
