import { useEffect, useSyncExternalStore } from 'react';

/**
 * Color scheme state. Source of truth is <meta name="color-scheme"> (CSS maps it to the
 * `color-scheme` property so light-dark() follows). PatternFly additionally needs the
 * .pf-v6-theme-dark class, which we keep in sync. Default is dark, per product brief.
 */
export type SchemePref = 'dark' | 'light' | 'light dark';
const KEY = 'color-scheme';
const DEFAULT: SchemePref = 'dark';
const mq = () => matchMedia('(prefers-color-scheme: dark)');

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function readPref(): SchemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'dark' || v === 'light' || v === 'light dark') return v;
  } catch {
    /* storage blocked */
  }
  return DEFAULT;
}

export function resolved(pref: SchemePref): 'dark' | 'light' {
  return pref === 'light dark' ? (mq().matches ? 'dark' : 'light') : pref;
}

function apply(pref: SchemePref) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = pref;
  const dark = resolved(pref) === 'dark';
  document.documentElement.classList.toggle('pf-v6-theme-dark', dark);
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', dark ? '#151515' : '#ffffff');
}

export function setScheme(pref: SchemePref) {
  try {
    if (pref === DEFAULT) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* still apply for this session */
  }
  const run = () => {
    apply(pref);
    emit();
  };
  // Cross-fade the scheme change where supported.
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(run);
  } else run();
}

let current: SchemePref = typeof window === 'undefined' ? DEFAULT : readPref();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Hook: current preference + resolved scheme. Keeps tabs and system changes in sync. */
export function useScheme(): { pref: SchemePref; scheme: 'dark' | 'light'; set: (p: SchemePref) => void } {
  const pref = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) {
        current = readPref();
        apply(current);
        emit();
      }
    };
    const onSystem = () => {
      if (current === 'light dark') {
        apply(current);
        emit();
      }
    };
    window.addEventListener('storage', onStorage);
    const m = mq();
    m.addEventListener('change', onSystem);
    return () => {
      window.removeEventListener('storage', onStorage);
      m.removeEventListener('change', onSystem);
    };
  }, []);
  return {
    pref,
    scheme: resolved(pref),
    set: (p) => {
      current = p;
      setScheme(p);
    },
  };
}
