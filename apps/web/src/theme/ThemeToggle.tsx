import { MenuToggle, Select, SelectList, SelectOption } from '@patternfly/react-core';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { useScheme, type SchemePref } from './theme';

const OPTIONS: { value: SchemePref; label: string; icon: typeof Moon }[] = [
  { value: 'dark', label: 'Dark (default)', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'light dark', label: 'Match system', icon: Monitor },
];

export function ThemeToggle() {
  const { pref, scheme, set } = useScheme();
  const [open, setOpen] = useState(false);
  const Icon = pref === 'light dark' ? Monitor : scheme === 'dark' ? Moon : Sun;
  return (
    <Select
      isOpen={open}
      selected={pref}
      onSelect={(_e, v) => {
        set(v as SchemePref);
        setOpen(false);
      }}
      onOpenChange={setOpen}
      popperProps={{ position: 'right' }}
      toggle={(ref) => (
        <MenuToggle
          ref={ref}
          variant="plain"
          isExpanded={open}
          onClick={() => setOpen((o) => !o)}
          aria-label={`Color theme: ${OPTIONS.find((o) => o.value === pref)?.label}`}
          icon={<Icon size={18} aria-hidden />}
        />
      )}
    >
      <SelectList aria-label="Color theme">
        {OPTIONS.map((o) => (
          <SelectOption key={o.value} value={o.value} icon={<o.icon size={16} aria-hidden />}>
            {o.label}
          </SelectOption>
        ))}
      </SelectList>
    </Select>
  );
}
