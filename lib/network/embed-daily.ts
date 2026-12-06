// Keeps the stored search vectors current in the live server: once a day, people whose search text
// changed (or who are new) get a fresh vector from the model the stored vectors were made with.
// Unchanged people are skipped by their text hash, so a quiet day embeds nobody.

import type postgres from "postgres"
import type { Embedder } from "@/lib/embed/embedder"
import { embedPeople, type EmbedPeopleSummary } from "@/lib/network/embed-people"

/** The model production's person_embeddings were written with. */
export const STORED_MODEL = "Xenova/bge-small-en-v1.5"
const DAY = 24 * 3_600_000
/** Any fixed number: the advisory lock that lets one server at a time run the embed. */
const EMBED_LOCK = 7_310_001

/** One run, holding the lock for its transaction. null when another server is already running it. */
export async function embedChangedPeople(sql: postgres.Sql | postgres.TransactionSql, embedder: Embedder): Promise<EmbedPeopleSummary | null> {
  const run = async (tx: postgres.TransactionSql) => {
    const [{ got }] = await tx<{ got: boolean }[]>`select pg_try_advisory_xact_lock(${EMBED_LOCK}) as got`
    return got ? embedPeople(tx, embedder, { write: true }) : null
  }
  return "savepoint" in sql ? sql.savepoint(run) : sql.begin(run)
}

/**
 * Runs `run` after `firstAfterMs` (10 minutes: not while the server is starting), then every day.
 * A failed run is logged; the next one still happens. Returns a stop function.
 */
export function startDailyEmbed(o: { run: () => Promise<unknown>; firstAfterMs?: number; everyMs?: number; log?: (line: string) => void }): () => void {
  const log = o.log ?? ((line: string) => console.warn(line))
  const once = () => o.run().catch((e: unknown) => log(`[embed-daily] run failed: ${e instanceof Error ? e.message : String(e)}`))
  let every: ReturnType<typeof setInterval> | undefined
  const first = setTimeout(() => {
    void once()
    every = setInterval(() => void once(), o.everyMs ?? DAY)
    every.unref?.()
  }, o.firstAfterMs ?? 10 * 60_000)
  first.unref?.()
  return () => { clearTimeout(first); clearInterval(every) }
}
