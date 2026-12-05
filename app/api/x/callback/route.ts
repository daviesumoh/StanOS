import { getStore } from "@/lib/db/memory"
import { finishLogin } from "@/lib/x/client"
import { startXPolling } from "@/lib/x/poll"

export const dynamic = "force-dynamic"

/** X sends @StanOS back here after authorizing. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  if (q.get("error")) return new Response(`X said: ${q.get("error")}`, { status: 400 })
  try {
    const { username } = await finishLogin(q.get("state") ?? "", q.get("code") ?? "")
    startXPolling(getStore())
    return new Response(`Connected @${username}. StanOS now answers its X DMs.`, { headers: { "Content-Type": "text/plain; charset=utf-8" } })
  } catch (e) {
    return new Response(`Couldn't connect: ${(e as Error).message}`, { status: 400 })
  }
}
