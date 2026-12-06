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

export function persistent(env: Record<string, string | undefined> = process.env): boolean {
  return env.STANOS_PERSIST !== "0" && env.npm_lifecycle_event !== "test" && !env.NODE_TEST_CONTEXT
}

/**
 * Postgres holds the network, the cache and feedback once DATABASE_URL is set. Tests,
 * STANOS_PERSIST=0 and STANOS_STORE=memory (migrate-disk, which reads the files with a database
 * set) keep the files. The same switch as the store's (#66).
 */
export function usesPostgres(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.DATABASE_URL) && persistent(env) && env.STANOS_STORE !== "memory"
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

function saveNow(): void {
  if (g.__stanosCacheTimer) { clearTimeout(g.__stanosCacheTimer); g.__stanosCacheTimer = null }
  if (!persistent() || !g.__stanosCache) return
  mkdirSync(path.dirname(file()), { recursive: true })
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries())))
  renameSync(tmp, file()) // never leave a half-written cache
}

function scheduleSave(): void {
  if (!persistent() || g.__stanosCacheTimer) return
  g.__stanosCacheTimer = setTimeout(saveNow, 1000)
  g.__stanosCacheTimer.unref?.()
  onShutdown(saveNow)
}

// ---- Shutdown: Railway sends SIGTERM on redeploy. Pending writes (batched for a second) are
// flushed first, so a job marked done never loses the data it produced. A flush may be async
// (the network's Postgres writes): the exit waits for it, up to 5 seconds. If another handler
// (Next.js) exits the process first, changes from the last second can be lost.
const flushers = new Set<() => void | Promise<unknown>>()
let hooked = false
export function onShutdown(flush: () => void | Promise<unknown>): void {
  flushers.add(flush)
  if (hooked) return
  hooked = true
  let flushing: Promise<unknown> | null = null
  const run = () => (flushing ??= Promise.allSettled([...flushers].map(async (f) => f()))
    .finally(() => { flushing = null }))
  process.on("beforeExit", () => { void run() })
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    const handler = () => {
      const limit = new Promise((resolve) => setTimeout(resolve, 5000).unref())
      void Promise.race([run(), limit]).then(() => {
        // If nothing else (Next.js) handles the signal, exit as the default would have.
        if (process.listenerCount(sig) === 1) process.exit(sig === "SIGTERM" ? 143 : 130)
      })
    }
    process.on(sig, handler)
  }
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
