// Node-only start-up (imported by instrumentation.ts on the Node.js runtime only): load the
// network and the cache from Postgres, start the daily embed of new and changed people, then resume
// answering @StanOS's X DMs if it's connected.
import { getStore } from "@/lib/db/memory"
import { loadCacheFromDatabase, usesPostgres } from "@/lib/cache"
import { loadNetworkFromDatabase } from "@/lib/tools/network-data"
import { xConnected } from "@/lib/x/client"
import { xOn } from "@/lib/x/enabled"
import { startXPolling } from "@/lib/x/poll"
import { startXChatStream } from "@/lib/x/stream"

import { ensureJobLoop } from "@/lib/jobs/runner"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"

export async function start(): Promise<void> {
  // Before the first request, and before X, whose sign-in state is in the cache. If the database
  // can't be read the server doesn't start, rather than run, and save new changes, without them.
  if (usesPostgres()) await Promise.all([loadNetworkFromDatabase(), loadCacheFromDatabase()])
  // Opt-in: embed the network in the background so the first semantic search isn't a cold one.
  if (process.env.STANOS_SEARCH === "hybrid" && process.env.STANOS_EMBED_WARMUP === "1") {
    void import("@/lib/embed/warm").then((m) => m.startWarmup()).catch((error) => console.warn(`[embed] warm-up not started: ${String(error).slice(0, 200)}`))
  }
  // Daily, a fresh stored vector for anyone new or whose bio, role or handles changed.
  if (usesPostgres()) {
    const [{ db }, { localEmbedder }, daily] = await Promise.all([import("@/lib/db/client"), import("@/lib/embed/embedder"), import("@/lib/network/embed-daily")])
    const embedder = localEmbedder(daily.STORED_MODEL)
    daily.startDailyEmbed({
      run: async () => {
        const s = await daily.embedChangedPeople(db(), embedder)
        console.log(s ? `[embed-daily] ${s.embedded} embedded, ${s.unchanged} unchanged` : "[embed-daily] skipped: another server is running it")
      },
    })
  }
  ensureJobLoop(getStore(), { send: sendLinqMessage, group: createLinqGroup })
  if (xOn() && xConnected()) {
    startXPolling(getStore())
    startXChatStream(getStore()) // only once X Chat keys are set up
  }
}
