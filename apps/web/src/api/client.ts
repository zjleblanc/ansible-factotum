export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

export function qs(params: Params = {}): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    u.set(k, v === true ? '1' : String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

export async function api<T>(path: string, params?: Params, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}${qs(params)}`, { headers: { Accept: 'application/json' }, ...init });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* non-JSON */
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}
