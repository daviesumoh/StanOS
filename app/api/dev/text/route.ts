import { randomUUID } from "node:crypto"
import { getStore } from "@/lib/db/memory"
import { imessageHandle } from "@/lib/demo/team"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import type { SentMessage } from "@/lib/linq/send"

/** Local stand-in for an iMessage. Production has no inbox here. */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return Response.json({ error: "not found" }, { status: 404 })
  }
  const host = (request.headers.get("host") ?? "").split(":")[0]
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") {
    return Response.json({ error: "not found" }, { status: 404 })
  }

  let body: { from?: string; text?: string }
  try {
    body = (await request.json()) as { from?: string; text?: string }
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 })
  }
  const from = imessageHandle(body.from ?? "")
  const text = (body.text ?? "").trim()
  if (!from || !text) {
    return Response.json({ error: "from and text are required" }, { status: 400 })
  }

  const id = randomUUID()
  const send = async (to: string, reply: string): Promise<SentMessage> => {
    return { messageId: `local-${id}`, chatId: `local-${to}` }
  }
  const result = await handleInbound({
    store: getStore(),
    deliveryId: id,
    send,
    group: async (phones, reply) => send(phones.join(","), reply),
    message: {
      eventId: id,
      messageId: id,
      chatId: `local-${from}`,
      isGroup: false,
      from,
      text,
      sentAt: new Date().toISOString(),
    },
  })
  const reply = result.status === "replied" ? result.reply : ""
  return Response.json({ from, status: result.status, reply })
}
