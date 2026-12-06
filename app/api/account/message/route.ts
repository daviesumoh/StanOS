import { CONNECT_BY_TEXT, linkMessagingAccount } from "@/lib/account/activity"
import { currentUser } from "@/lib/auth/cookie"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { sendLinqMessage, type SentMessage } from "@/lib/linq/send"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const user = await currentUser()
  if (!user) return Response.json({ error: "Log in to text StanOS." }, { status: 401 })
  const phone = normalizePhone(user.profile.phone) || user.profile.phone
  if (!phone) return Response.json({ error: "Add a phone number first." }, { status: 400 })
  let body: { text?: string; introId?: string; expectedReviewing?: boolean; expectedDraft?: string }
  try {
    body = (await request.json()) as { text?: string }
  } catch {
    return Response.json({ error: "Send the message as JSON." }, { status: 400 })
  }
  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (!text) return Response.json({ error: "Write a message first." }, { status: 400 })

  // Web sign-up never proves the number: only a thread this account provably owns, never a new one.
  const messaging = await linkMessagingAccount(user)
  if (!messaging) return Response.json({ error: CONNECT_BY_TEXT }, { status: 403 })
  if (body.introId) {
    const intro = typeof body.introId === "string" ? await getStore().findIntro(body.introId) : null
    if (!intro || intro.user_id !== messaging.id) return Response.json({ error: "Introduction not found." }, { status: 404 })
    if (!["proposed", "reviewing"].includes(intro.status) || body.expectedReviewing !== (intro.status === "reviewing") || body.expectedDraft !== (intro.draft ?? "")) {
      return Response.json({ error: "This introduction changed. Refresh to review the latest message." }, { status: 409 })
    }
  }
  const id = crypto.randomUUID()
  const send = async (to: string, reply: string): Promise<SentMessage> => {
    try {
      return await sendLinqMessage(to, reply)
    } catch (error) {
      // An undelivered ask must not be recorded as sent. A failed copy of the
      // acknowledgement to the requester can still be shown in their web thread.
      if (to !== phone) throw error
      console.warn("[account] text delivery failed", error)
      return { messageId: `web-${crypto.randomUUID()}`, chatId: `web-${to}` }
    }
  }
  const result = await handleInbound({
    store: getStore(),
    deliveryId: id,
    keepOnError: true,
    introId: body.introId,
    send,
    group: async (phones, reply) => send(phones.join(","), reply),
    message: {
      eventId: id,
      messageId: id,
      chatId: `web-${phone}`,
      isGroup: false,
      from: phone,
      text,
      sentAt: new Date().toISOString(),
    },
  })
  return Response.json({ status: result.status, reply: result.status === "replied" ? result.reply : "" })
}
