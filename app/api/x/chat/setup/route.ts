import { getStore } from "@/lib/db/memory"
import { setupXChat } from "@/lib/x/chat"
import { startXChatStream } from "@/lib/x/stream"
import { xOn } from "@/lib/x/enabled"

export const dynamic = "force-dynamic"

/** /api/x/chat/setup?key=X_LOGIN_KEY: register @StanOS's X Chat keys, subscribe, start the stream. */
export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get("key")
  if (!process.env.X_LOGIN_KEY || key !== process.env.X_LOGIN_KEY) return new Response("Not allowed.", { status: 403 })
  if (!xOn()) return new Response("X is turned off.", { status: 404 })
  try {
    const r = await setupXChat()
    startXChatStream(getStore())
    return Response.json({ ok: true, ...r })
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 })
  }
}
