import { linkMessagingAccount } from "@/lib/account/activity"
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
  let body: { text?: string }
  try {
    body = (await request.json()) as { text?: string }
  } catch {
    return Response.json({ error: "Send the message as JSON." }, { status: 400 })
  }
  const text = body.text?.trim() ?? ""
  if (!text) return Response.json({ error: "Write a message first." }, { status: 400 })

  await linkMessagingAccount(user)
  const id = crypto.randomUUID()
  const send = async (to: string, reply: string): Promise<SentMessage> => {
    try {
      return await sendLinqMessage(to, reply)
    } catch (error) {
      console.warn("[account] text delivery failed", error)
      return { messageId: `web-${crypto.randomUUID()}`, chatId: `web-${to}` }
    }
  }
  const result = await handleInbound({
    store: getStore(),
    deliveryId: id,
    keepOnError: true,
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
