// Node-only start-up (imported by instrumentation.ts on the Node.js runtime only): resume
// answering @StanOS's X DMs if it's connected.
import { getStore } from "@/lib/db/memory"
import { xConnected } from "@/lib/x/client"
import { startXPolling } from "@/lib/x/poll"
import { startXChatStream } from "@/lib/x/stream"

if (xConnected()) {
  startXPolling(getStore())
  startXChatStream(getStore()) // only once X Chat keys are set up
}
