/** Extract numeric time-series points from a dynamic facts document. */
export function extractMetrics(doc: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  const f = (doc.facts ?? {}) as Record<string, any>;
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  const put = (k: string, v: unknown) => {
    const n = num(v);
    if (Number.isFinite(n)) out[k] = n;
  };

  put('loadavg.1m', f.loadavg?.['1m']);
  put('loadavg.5m', f.loadavg?.['5m']);
  put('loadavg.15m', f.loadavg?.['15m']);
  put('uptime_seconds', f.uptime_seconds);
  put('memfree_mb', f.memfree_mb);
  put('swapfree_mb', f.swapfree_mb);

  const real = f.memory_mb?.real;
  if (real && Number.isFinite(num(real.used)) && Number.isFinite(num(real.free))) {
    const total = num(real.used) + num(real.free);
    if (total > 0) out['memory.used_pct'] = (num(real.used) / total) * 100;
  }
  const nocache = f.memory_mb?.nocache;
  if (nocache && Number.isFinite(num(nocache.used)) && Number.isFinite(num(nocache.free))) {
    const total = num(nocache.used) + num(nocache.free);
    if (total > 0) out['memory.nocache_used_pct'] = (num(nocache.used) / total) * 100;
  }

  if (Array.isArray(f.mounts)) {
    let max = 0;
    for (const m of f.mounts) {
      const used = num(m?.block_used);
      const avail = num(m?.block_available);
      if (!Number.isFinite(used) || !Number.isFinite(avail) || used + avail === 0) continue;
      const pct = (used / (used + avail)) * 100;
      out[`mount.${m.mount}.used_pct`] = pct;
      max = Math.max(max, pct);
    }
    out['mount.max_used_pct'] = max;
  }
  return out;
}
