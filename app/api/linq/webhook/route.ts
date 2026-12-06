import { getStore } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { ensureJobLoop } from "@/lib/jobs/runner"
import { parseInbound, parseReaction } from "@/lib/linq/parse"
import { onReaction } from "@/lib/feedback"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"
import { verifyWebhook, WebhookVerificationError } from "@/lib/linq/verify"

/** `npm run dev` on this machine. A public host still has to present Linq's signature. */
function isLocalDevRequest(request: Request): boolean {
  if (process.env.NODE_ENV === "production") return false
  const host = (request.headers.get("host") ?? "").split(":")[0]
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]"
}

export async function POST(request: Request) {
  ensureJobLoop(getStore(), { send: sendLinqMessage, group: createLinqGroup })
  const secret = process.env.LINQ_WEBHOOK_SECRET
  const localDev = isLocalDevRequest(request)
  if (!secret && !localDev) {
    return Response.json({ error: "LINQ_WEBHOOK_SECRET is not set" }, { status: 500 })
  }

  const rawBody = await request.text()
  if (!localDev) {
    try {
      verifyWebhook({
        rawBody,
        id: request.headers.get("webhook-id"),
        timestamp: request.headers.get("webhook-timestamp"),
        signature: request.headers.get("webhook-signature"),
        secret: secret ?? "",
      })
    } catch (error) {
      if (error instanceof WebhookVerificationError) {
        return Response.json({ error: error.message }, { status: 401 })
      }
      throw error
    }
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 })
  }

  // A tapback on a StanOS reply: feedback (lib/feedback.ts).
  const reaction = parseReaction(body)
  if (reaction) {
    const store = getStore()
    const user = await store.findUserByPhone(reaction.from)
    if (!user || !await store.claimEvent(reaction.eventId)) return Response.json({ status: "ignored" })
    const ask = await onReaction(store, { user, chatLinqId: reaction.chatId, messageLinqId: reaction.messageId, type: reaction.type, now: new Date() })
    if (ask) await sendLinqMessage(reaction.from, ask).catch(() => undefined)
    return Response.json({ status: "feedback" })
  }

  let parsed: ReturnType<typeof parseInbound>
  try {
    parsed = parseInbound(body)
  } catch (error) {
    const message = error instanceof Error ? error.message : "bad payload"
    return Response.json({ error: message }, { status: 400 })
  }
  if (parsed.kind === "ignore") {
    return Response.json({ status: "ignored", event_type: parsed.eventType })
  }

  try {
    const result = await handleInbound({
      store: getStore(),
      deliveryId: request.headers.get("webhook-id") ?? parsed.message.eventId,
      message: parsed.message,
      send: sendLinqMessage,
    })
    return Response.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : "send failed"
    return Response.json({ error: message }, { status: 500 })
  }
}
