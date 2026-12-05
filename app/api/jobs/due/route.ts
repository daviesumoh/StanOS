import { getStore } from "@/lib/db/memory"
import { handleDueJobs } from "@/lib/jobs/due"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"

export const dynamic = "force-dynamic"

export function GET(request: Request) {
  return handleDueJobs(request, {
    store: getStore(),
    messenger: { send: sendLinqMessage, group: createLinqGroup },
  })
}
