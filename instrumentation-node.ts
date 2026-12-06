// Node-only start-up (imported by instrumentation.ts on the Node.js runtime only): load the
// network from Postgres, then resume answering @StanOS's X DMs if it's connected.
import { getStore } from "@/lib/db/memory"
import { usesPostgres } from "@/lib/cache"
import { loadNetworkFromDatabase } from "@/lib/tools/network-data"
import { xConnected } from "@/lib/x/client"
import { startXPolling } from "@/lib/x/poll"
import { startXChatStream } from "@/lib/x/stream"

export async function start(): Promise<void> {
  // Before the first request: tools read this copy. If the database can't be read the server
  // doesn't start, rather than run, and save new changes, without the network.
  if (usesPostgres()) await loadNetworkFromDatabase()
  if (xConnected()) {
    startXPolling(getStore())
    startXChatStream(getStore()) // only once X Chat keys are set up
  }
}
