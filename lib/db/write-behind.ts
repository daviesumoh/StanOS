// Saving in-memory state to Postgres a moment after each change (the network, the cache,
// feedback), the way the files on the server's disk were saved. The app keeps its synchronous
// reads and writes; changes queue here and are saved in order.

import type postgres from "postgres"
import { db } from "@/lib/db/client"

/** A value the database refuses (SQLSTATE classes 22 and 23): retrying can't help. */
export function isRefusal(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code
  return typeof code === "string" && (code.startsWith("22") || code.startsWith("23"))
}

/**
 * Applies each change in its own savepoint, in order. A change the database refuses is skipped
 * and reported by kind (`change[0]`) and error code, never its values; any other error is thrown,
 * so the caller retries the whole batch. Changes must be idempotent for that retry to be safe.
 */
export async function applyEach<T extends readonly [string, ...unknown[]]>(
  tx: postgres.TransactionSql,
  changes: T[],
  applyOne: (sql: postgres.TransactionSql, change: T) => Promise<unknown>,
): Promise<{ applied: number; refused: Array<{ op: T[0]; code: string }> }> {
  let applied = 0
  const refused: Array<{ op: T[0]; code: string }> = []
  for (const change of changes) {
    try {
      await tx.savepoint((sp) => applyOne(sp, change))
      applied++
    } catch (e) {
      if (!isRefusal(e)) throw e
      refused.push({ op: change[0], code: (e as { code: string }).code })
    }
  }
  return { applied, refused }
}

/**
 * Changes waiting to be saved, in order. They are saved together `delayMs` after the first, or
 * at once by flush (at shutdown). After a failure the batch stays first in line and is retried
 * after twice the last wait, up to `maxDelayMs`.
 */
export class WriteQueue<T> {
  private waiting: T[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private failures = 0
  lastError: string | null = null

  constructor(
    private readonly save: (batch: T[]) => Promise<void>,
    private readonly options: { delayMs?: number; maxDelayMs?: number; onError?: (e: unknown, failures: number) => void } = {},
  ) {}

  get pending(): number {
    return this.waiting.length
  }

  push(change: T): void {
    this.waiting.push(change)
    this.schedule(this.options.delayMs ?? 1000)
  }

  /** Saves until nothing is waiting, including changes made meanwhile; stops at a failure. */
  async flush(): Promise<void> {
    for (;;) {
      // Checked and claimed in one step (saveBatch sets running before it awaits), so two
      // flushes never save the same batch.
      while (this.running) await this.running
      if (!this.waiting.length) return
      const failures = this.failures
      await this.saveBatch()
      if (this.failures > failures) return
    }
  }

  private async saveBatch(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    const batch = this.waiting.slice()
    this.running = (async () => {
      try {
        await this.save(batch)
        this.waiting.splice(0, batch.length)
        this.failures = 0
        this.lastError = null
      } catch (e) {
        this.failures++
        this.lastError = e instanceof Error ? e.message : String(e)
        this.options.onError?.(e, this.failures)
        const base = this.options.delayMs ?? 1000
        this.schedule(Math.min(base * 2 ** this.failures, this.options.maxDelayMs ?? 60_000))
      } finally {
        this.running = null
      }
    })()
    await this.running
  }

  private schedule(ms: number): void {
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; void this.flush() }, ms)
    this.timer.unref?.()
  }
}

type Refusals<T extends readonly [string, ...unknown[]]> = { refused: Array<{ op: T[0]; code: string }> }

/**
 * A queue that saves each batch in one transaction a quarter-second after the first change. It
 * logs, under `label`, the kind and code of each refused change and the code of each failed try:
 * never the values, which are people's data.
 */
export function postgresWrites<T extends readonly [string, ...unknown[]]>(
  label: string,
  apply: (tx: postgres.TransactionSql, batch: T[]) => Promise<Refusals<T>>,
): WriteQueue<T> {
  const queue: WriteQueue<T> = new WriteQueue<T>(async (batch) => {
    const { refused } = await db().begin((tx) => apply(tx, batch))
    for (const r of refused) console.warn(`[${label}] Postgres refused a ${r.op} change (${r.code}); it is kept in memory only`)
  }, {
    delayMs: 250,
    onError: (e, failures) => console.error(`[${label}] saving ${queue.pending} changes to Postgres failed (try ${failures}), retrying: ${(e as { code?: string })?.code ?? (e as Error)?.message}`),
  })
  return queue
}
