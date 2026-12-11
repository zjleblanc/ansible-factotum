import type { CommitRef, FactKind, HostRef, SoftwareType } from '@factotum/core';
import {
  Button,
  Divider,
  MenuSearch,
  MenuSearchInput,
  MenuToggle,
  SearchInput,
  Select,
  SelectList,
  SelectOption,
  Tooltip,
  ToggleGroup,
  ToggleGroupItem,
} from '@patternfly/react-core';
import { Filter, GitCommitHorizontal, History, Minus, Plus } from 'lucide-react';
import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react';
import { useHostCommits, useResolvedRevs, type HostCommitArgs } from '../api/hooks';
import { relTime, runLabel, shortDateTime, shortSha } from '../lib/format';

/** Labels for symbolic values (older links can still carry `prev` / `none`). */
const SPECIAL: Record<string, string> = {
  HEAD: 'Latest (HEAD)',
  lastchange: 'Most recent drift',
  prev: 'Previous commit',
  none: 'No comparison',
};

interface Common {
  host: HostRef;
  kind: FactKind;
  /** On the packages / services tabs, count differing package / service rows instead of facts. */
  category?: SoftwareType;
  value: string;
  onChange: (v: string) => void;
}

/** "±N" total differences from the chosen Current; blank when identical. */
function ChangeCount({ n }: { n: number | null }) {
  if (!n) return null;
  return (
    <span className="fx-rev-count" title={`${n.toLocaleString()} difference${n === 1 ? '' : 's'} from Current`}>
      <Plus size={10} aria-hidden data-op="add" />
      <Minus size={10} aria-hidden data-op="remove" />
      <span className="fx-num">{n.toLocaleString()}</span>
      <span className="fx-visually-hidden"> differences from Current</span>
    </span>
  );
}

const commitText = (c: CommitRef) => `${shortDateTime(c.ts)} · ${runLabel(c.runId)}`;

/** Toggle content: the commit's date and run, with an optional hint underneath (Latest, Most recent drift…). */
function ToggleText({ id, text, hint }: { id: string; text: ReactNode; hint?: string }) {
  return (
    <span id={id} className="fx-rev-toggle">
      <span>{text}</span>
      {hint && <span className="fx-rev-hint">{hint}</span>}
    </span>
  );
}

/** A picker with its label above it, left-aligned. */
function PickerField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="fx-picker-field">
      <span id={id} className="fx-picker-label">
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * Searchable, paged commit menu shared by both pickers. Each entry shows its total differences
 * from the chosen Current revision (blank when identical).
 */
function CommitSelect({
  host,
  args,
  value,
  onChange,
  label,
  labelledBy,
  className,
  menuClassName,
  icon,
  toggleText,
  top,
  searchAction,
}: {
  host: HostRef;
  args: Omit<HostCommitArgs, 'q'>;
  value: string;
  onChange: (v: string) => void;
  label: string;
  /** Ids of the field label and the toggle text (accessible name of the toggle). */
  labelledBy: string;
  className: string;
  /** Class on the menu (role color for its selected-item check). */
  menuClassName: string;
  icon: ReactNode;
  toggleText: ReactNode;
  /** Extra options above the commit list (e.g. Latest). */
  top?: { value: string; label: string }[];
  /** Control to the right of the search box (e.g. the drift filter). */
  searchAction?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const q = term.length >= 2 ? term : undefined;
  const commits = useHostCommits(host, { ...args, q }, open);
  const rows = useMemo(() => commits.data?.pages.flatMap((p) => p.commits) ?? [], [commits.data]);

  return (
    <Select
      className={menuClassName}
      isOpen={open}
      selected={value}
      onOpenChange={setOpen}
      shouldFocusFirstItemOnOpen={false}
      onSelect={(_e, v) => {
        if (v === '__more') {
          void commits.fetchNextPage();
          return;
        }
        if (v === '__none') return;
        onChange(String(v));
        setOpen(false);
      }}
      isScrollable
      toggle={(ref) => (
        <MenuToggle ref={ref} className={className} onClick={() => setOpen((o) => !o)} isExpanded={open} icon={icon} aria-labelledby={labelledBy}>
          {toggleText}
        </MenuToggle>
      )}
    >
      <MenuSearch>
        <MenuSearchInput>
          <div className="fx-rev-search">
            <SearchInput
              aria-label={`Search ${label.toLowerCase()} commits by sha or job number`}
              placeholder="sha or job #"
              value={search}
              onChange={(_e, v) => setSearch(v)}
              onClear={() => setSearch('')}
            />
            {searchAction}
          </div>
        </MenuSearchInput>
      </MenuSearch>
      <Divider />
      <SelectList aria-label={`${label} commits`}>
        {!q &&
          top?.map((t) => (
            <SelectOption key={t.value} value={t.value}>
              {t.label}
            </SelectOption>
          ))}
        {rows.map((c) => (
          <SelectOption key={c.sha} value={c.sha} description={`${runLabel(c.runId)} · ${shortSha(c.sha)}`}>
            <span className="fx-rev-option">
              <span>
                {shortDateTime(c.ts)} <span className="fx-subtle">({relTime(c.ts)})</span>
              </span>
              <ChangeCount n={c.count} />
            </span>
          </SelectOption>
        ))}
        {commits.isLoading && (
          <SelectOption value="__none" isLoading isDisabled>
            Loading commits…
          </SelectOption>
        )}
        {!commits.isLoading && rows.length === 0 && (
          <SelectOption value="__none" isDisabled>
            {q ? `No commits match "${q}"` : 'No commits'}
          </SelectOption>
        )}
        {commits.hasNextPage && (
          <SelectOption value="__more" isLoadButton isLoading={commits.isFetchingNextPage}>
            View more…
          </SelectOption>
        )}
      </SelectList>
    </Select>
  );
}

/** Current: Latest or any commit of this host's inventory since its first collection. */
export function CurrentPicker({ host, kind, category, value, onChange }: Common) {
  const labelId = useId();
  const textId = useId();
  const r = useResolvedRevs(host, kind, value);
  const text = r.data ? commitText(r.data.at) : value === 'HEAD' ? SPECIAL.HEAD : shortSha(value);
  return (
    <PickerField id={labelId} label="Current">
      <CommitSelect
        host={host}
        args={{ kind, category, role: 'at', current: value }}
        value={value}
        onChange={onChange}
        label="Current"
        labelledBy={`${labelId} ${textId}`}
        className="fx-picker-at"
        menuClassName="fx-rev-menu-current"
        icon={<GitCommitHorizontal size={16} aria-hidden />}
        toggleText={<ToggleText id={textId} text={text} hint={value === 'HEAD' ? 'Latest' : undefined} />}
        top={[{ value: 'HEAD', label: SPECIAL.HEAD }]}
      />
    </PickerField>
  );
}

/**
 * Previous: a fixed "Most recent drift" choice (the last state that differs from Current), or any older
 * commit. The list defaults to commits with drift relative to Current; the filter icon toggles all commits.
 * The toggle always shows the resolved commit's date, with a hint for symbolic choices.
 */
export function PreviousPicker({ host, kind, category, value, current, onChange }: Common & { current: string }) {
  const [all, setAll] = useState(false);
  const labelId = useId();
  const textId = useId();
  const lastId = useId();
  const lastChange = value === 'lastchange';
  // The Most recent drift button always shows which commit that is (relative to Current).
  const last = useResolvedRevs(host, kind, current, 'lastchange');
  const lastCommit = last.data?.compare;
  const lastText = lastCommit ? commitText(lastCommit) : last.isLoading ? '…' : 'No prior drift';
  // The dropdown shows a picked commit; while Most recent drift is active it only invites a pick.
  const picked = useResolvedRevs(host, kind, current, value);
  const pickedText =
    value === 'none'
      ? SPECIAL.none
      : picked.data?.compare
        ? commitText(picked.data.compare)
        : picked.isLoading
          ? '…'
          : value in SPECIAL
            ? 'No earlier state'
            : shortSha(value);
  return (
    <PickerField id={labelId} label="Previous">
      <span className="fx-row fx-rev-controls">
        <ToggleGroup aria-label="Previous revision shortcut" className="fx-rev-btn">
          <ToggleGroupItem
            text={<ToggleText id={lastId} text={lastText} hint={lastCommit ? SPECIAL.lastchange : undefined} />}
            isSelected={lastChange}
            onChange={() => onChange('lastchange')}
          />
        </ToggleGroup>
        <CommitSelect
          host={host}
          args={{ kind, category, role: 'compare', current, changesOnly: !all }}
          value={value}
          onChange={onChange}
          label="Previous"
          labelledBy={`${labelId} ${textId}`}
          className="fx-picker-base"
          menuClassName="fx-rev-menu-previous"
          icon={<History size={16} aria-hidden />}
          toggleText={
            lastChange ? (
              <ToggleText id={textId} text={<span className="fx-subtle">Pick a commit…</span>} />
            ) : (
              <ToggleText id={textId} text={pickedText} hint={value === 'prev' ? SPECIAL.prev : undefined} />
            )
          }
          searchAction={
            <Tooltip content={all ? 'Showing all commits. Click to show only commits with drift.' : 'Showing only commits with drift. Click to show all commits.'}>
              <Button
                variant="plain"
                className="fx-rev-filter"
                aria-label="Only commits with drift"
                aria-pressed={!all}
                onClick={() => setAll((a) => !a)}
                icon={<Filter size={16} aria-hidden />}
              />
            </Tooltip>
          }
        />
      </span>
    </PickerField>
  );
}
