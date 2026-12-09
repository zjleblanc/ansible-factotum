import type { FactKind, HostRef } from '@factotum/core';
import { Divider, MenuToggle, Select, SelectGroup, SelectList, SelectOption } from '@patternfly/react-core';
import { GitCommitHorizontal, History } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useHostHistory } from '../api/hooks';
import { relTime, runLabel, shortDateTime, shortSha } from '../lib/format';

const SPECIAL: Record<string, string> = {
  HEAD: 'Latest (HEAD)',
  prev: 'Previous run (HEAD~1)',
  lastchange: 'Before last change',
  none: 'No comparison',
};

/**
 * Pick a revision from this host's own history (commits where its facts changed),
 * plus symbolic choices. Deep history pages in on demand.
 */
export function RevisionPicker({
  host,
  kind,
  value,
  onChange,
  label,
  mode,
}: {
  host: HostRef;
  kind: FactKind;
  value: string;
  onChange: (v: string) => void;
  label: string;
  mode: 'at' | 'compare';
}) {
  const [open, setOpen] = useState(false);
  const hist = useHostHistory(host, kind, kind === 'static');
  const revs = useMemo(() => hist.data?.pages.flatMap((p) => p.revisions) ?? [], [hist.data]);
  const specials = mode === 'at' ? ['HEAD'] : ['prev', 'lastchange', 'none'];
  const display = SPECIAL[value] ?? (() => {
    const r = revs.find((x) => x.sha.startsWith(value));
    return r ? `${shortDateTime(r.ts)} · ${runLabel(r.runId)}` : shortSha(value);
  })();

  return (
    <Select
      isOpen={open}
      selected={value}
      onOpenChange={setOpen}
      onSelect={(_e, v) => {
        if (v === '__more') {
          void hist.fetchNextPage();
          return;
        }
        onChange(String(v));
        setOpen(false);
      }}
      isScrollable
      toggle={(ref) => (
        <MenuToggle
          ref={ref}
          className={mode === 'compare' ? 'fx-picker-base' : 'fx-picker-at'}
          onClick={() => setOpen((o) => !o)}
          isExpanded={open}
          icon={mode === 'compare' ? <History size={16} aria-hidden /> : <GitCommitHorizontal size={16} aria-hidden />}
        >
          <span className="fx-subtle">{label}:</span> {display}
        </MenuToggle>
      )}
    >
      <SelectList aria-label={label}>
        {specials.map((s) => (
          <SelectOption key={s} value={s}>
            {SPECIAL[s]}
          </SelectOption>
        ))}
      </SelectList>
      <Divider />
      <SelectGroup label={kind === 'static' ? 'Revisions with drift' : 'Revisions'}>
        <SelectList>
          {revs.map((r) => (
            <SelectOption
              key={r.sha + r.kind}
              value={r.sha}
              description={`${runLabel(r.runId)} · ${shortSha(r.sha)} · ${r.summary ? `${r.summary.total} change${r.summary.total === 1 ? '' : 's'}` : 'not indexed'}`}
            >
              {shortDateTime(r.ts)} <span className="fx-subtle">({relTime(r.ts)})</span>
            </SelectOption>
          ))}
          {hist.hasNextPage && (
            <SelectOption value="__more" isLoading={hist.isFetchingNextPage}>
              Load older…
            </SelectOption>
          )}
        </SelectList>
      </SelectGroup>
    </Select>
  );
}
