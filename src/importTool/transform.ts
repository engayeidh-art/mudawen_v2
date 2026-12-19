// Pure helpers for the one-time Firestore -> D1 copy (no Firebase imports, so they can be tested in Node).

export type Plain = null | boolean | number | string | Plain[] | { [k: string]: Plain };

/** Converts Firestore values to what /api/admin/import stores (timestamps as {__ts: ms}). */
export function toPlain(v: unknown): Plain | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v as Plain;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return { __ts: v.getTime() };
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : toPlain(x))) as Plain[];
  if (typeof v === 'object') {
    const o = v as Record<string, unknown> & {
      toMillis?: () => number;
      toBase64?: () => string;
      path?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      firestore?: unknown;
    };
    if (typeof o.toMillis === 'function' && 'seconds' in o && 'nanoseconds' in o) return { __ts: o.toMillis() };
    if (typeof o.toBase64 === 'function') return o.toBase64();
    if (typeof o.path === 'string' && 'firestore' in o && 'id' in o) return o.path;
    if (typeof o.latitude === 'number' && typeof o.longitude === 'number' && typeof (o as { isEqual?: unknown }).isEqual === 'function') {
      return { latitude: o.latitude, longitude: o.longitude };
    }
    const out: Record<string, Plain> = {};
    for (const [k, x] of Object.entries(o)) {
      const p = toPlain(x);
      if (p !== undefined) out[k] = p;
    }
    return out;
  }
  return null;
}

/** Milliseconds from a converted value ({__ts}, number or date string), or null. */
export function msOf(v: Plain | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  if (typeof v === 'object' && !Array.isArray(v) && typeof (v as { __ts?: unknown }).__ts === 'number') {
    return (v as { __ts: number }).__ts;
  }
  return null;
}

export class Remap {
  map = new Map<string, string>();
  value(v: Plain): Plain {
    if (typeof v === 'string') return this.map.get(v) ?? v;
    if (Array.isArray(v)) return v.map((x) => this.value(x));
    if (v && typeof v === 'object') {
      const out: Record<string, Plain> = {};
      for (const [k, x] of Object.entries(v)) out[k] = this.value(x);
      return out;
    }
    return v;
  }
  path(p: string): string {
    const m = p.match(/^workspaces\/([^/]+)(\/.*)?$/);
    if (!m || !this.map.has(m[1])) return p;
    return `workspaces/${this.map.get(m[1])}${m[2] || ''}`;
  }
}

/** Times for the import row. Docs with no time of their own get a fixed time per source,
 *  so the newer database wins when the same doc is in both. */
export function rowTimes(data: { [k: string]: Plain }, fallbackMs: number) {
  const updated = msOf(data.updatedAt) ?? msOf(data.issuedAt) ?? msOf(data.createdAt) ?? fallbackMs;
  const created = msOf(data.createdAt) ?? updated;
  return { updatedAt: Math.trunc(updated), createdAt: Math.trunc(created) };
}

/** Rough JSON size, to keep each import call small. */
export function approxBytes(v: unknown): number {
  try {
    return JSON.stringify(v).length;
  } catch {
    return 0;
  }
}
