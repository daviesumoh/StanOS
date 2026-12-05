// A small persistent cache: namespaced keys with expiry times, in memory, saved to
// data/cache.json so paid or slow lookups (Apify lists, Gmail headers, event pages, embeddings)
// survive a restart. Writes are batched. Tests and STANOS_PERSIST=0 keep it in memory only.
//
// On Railway, mount a volume and set STANOS_DATA_DIR to it, or the file starts fresh on each deploy.
// The interface is small (get/set/remember) so a Postgres table can replace the file later.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

type Entry = { v: unknown; exp: number | null }

export const HOUR = 3_600_000
export const DAY = 24 * HOUR

export function persistent(): boolean {
  return process.env.STANOS_PERSIST !== "0" && process.env.npm_lifecycle_event !== "test" && !process.env.NODE_TEST_CONTEXT
}

/** Where saved data lives: STANOS_DATA_DIR (a Railway volume, say), else ./data. */
export const dataDir = () => process.env.STANOS_DATA_DIR || path.join(process.cwd(), "data")
const file = () => path.join(dataDir(), "cache.json")
const g = globalThis as unknown as { __stanosCache?: Map<string, Entry>; __stanosCacheTimer?: ReturnType<typeof setTimeout> | null }

function entries(): Map<string, Entry> {
  if (g.__stanosCache) return g.__stanosCache
  const m = new Map<string, Entry>()
  if (persistent() && existsSync(file())) {
    try {
      const now = Date.now()
      for (const [k, e] of Object.entries(JSON.parse(readFileSync(file(), "utf8")) as Record<string, Entry>)) if (e.exp == null || e.exp > now) m.set(k, e)
    } catch { /* a corrupt cache is just empty */ }
  }
  g.__stanosCache = m
  return m
}

function scheduleSave(): void {
  if (!persistent() || g.__stanosCacheTimer) return
  g.__stanosCacheTimer = setTimeout(() => {
    g.__stanosCacheTimer = null
    mkdirSync(path.dirname(file()), { recursive: true })
    const tmp = `${file()}.tmp`
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries())))
    renameSync(tmp, file()) // never leave a half-written cache
  }, 1000)
  g.__stanosCacheTimer.unref?.()
}

const k = (ns: string, key: string) => `${ns}\u0000${key}`

export function cacheGet<T>(ns: string, key: string): T | undefined {
  const e = entries().get(k(ns, key))
  if (!e) return undefined
  if (e.exp != null && e.exp <= Date.now()) { entries().delete(k(ns, key)); return undefined }
  return e.v as T
}

export function cacheSet(ns: string, key: string, value: unknown, ttlMs: number | null): void {
  entries().set(k(ns, key), { v: value, exp: ttlMs == null ? null : Date.now() + ttlMs })
  scheduleSave()
}

const inflight = new Map<string, Promise<unknown>>()

/** The cached value, or run `fn` once (concurrent callers share the run) and cache its result. */
export async function remember<T>(ns: string, key: string, ttlMs: number | null, fn: () => Promise<T>): Promise<T> {
  const hit = cacheGet<T>(ns, key)
  if (hit !== undefined) return hit
  const id = k(ns, key)
  const running = inflight.get(id)
  if (running) return running as Promise<T>
  const p = fn().then((v) => { cacheSet(ns, key, v, ttlMs); return v }).finally(() => inflight.delete(id))
  inflight.set(id, p)
  return p
}

export function clearCache(ns?: string): void {
  const m = entries()
  for (const key of [...m.keys()]) if (!ns || key.startsWith(`${ns}\u0000`)) m.delete(key)
  scheduleSave()
}
