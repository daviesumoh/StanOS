export type InboundMessage = {
  eventId: string
  messageId: string
  chatId: string
  isGroup: boolean
  from: string
  text: string
  sentAt: string
}

type Handle = { handle?: string; is_me?: boolean }

type Payload = {
  event_id?: string
  event_type?: string
  data?: {
    id?: string
    sent_at?: string
    chat?: { id?: string; is_group?: boolean }
    chat_id?: string
    is_group?: boolean
    sender_handle?: Handle
    from?: string
    from_handle?: Handle
    parts?: Array<{ type?: string; value?: string }>
    message?: { parts?: Array<{ type?: string; value?: string }>; text?: string }
  }
}

function textFromParts(parts: Array<{ type?: string; value?: string }> | undefined): string {
  if (!parts) return ""
  return parts
    .filter((part) => part.type === "text" && part.value)
    .map((part) => part.value)
    .join("\n")
}

/** Reads a Linq message.received body. Supports the 2026-02-03 and 2025-01-01 shapes. */
export function parseInbound(body: unknown): { kind: "message"; message: InboundMessage } | { kind: "ignore"; eventType: string } {
  const payload = body as Payload
  const eventType = payload.event_type ?? "unknown"
  if (eventType !== "message.received") return { kind: "ignore", eventType }
  const data = payload.data
  if (!data) throw new Error("message.received is missing data")

  const from = data.sender_handle?.handle ?? data.from_handle?.handle ?? data.from
  const chatId = data.chat?.id ?? data.chat_id
  const messageId = data.id
  const eventId = payload.event_id
  if (!from || !chatId || !messageId || !eventId) {
    throw new Error("message.received is missing sender, chat, or id")
  }

  const text = textFromParts(data.parts) || textFromParts(data.message?.parts) || data.message?.text || ""
  return {
    kind: "message",
    message: {
      eventId,
      messageId,
      chatId,
      isGroup: Boolean(data.chat?.is_group ?? data.is_group),
      from,
      text,
      sentAt: data.sent_at ?? new Date().toISOString(),
    },
  }
}
