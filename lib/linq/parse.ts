export type InboundImage = {
  url: string
  id: string | null
  mimeType: string | null
}

export type InboundMessage = {
  eventId: string
  messageId: string
  chatId: string
  isGroup: boolean
  from: string
  text: string
  sentAt: string
  /** Image parts from the webhook. Linq puts a download URL on each `media` part. */
  images?: InboundImage[]
  /** Other media: contact cards (.vcf) and files. */
  files?: InboundImage[]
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
    parts?: Array<{ type?: string; value?: string; url?: string; id?: string; mime_type?: string }>
    message?: { parts?: Array<{ type?: string; value?: string; url?: string; id?: string; mime_type?: string }>; text?: string }
  }
}

type Part = { type?: string; value?: string; url?: string; id?: string; mime_type?: string; filename?: string; name?: string }

function textFromParts(parts: Part[] | undefined): string {
  if (!parts) return ""
  return parts
    .filter((part) => part.type === "text" && part.value)
    .map((part) => part.value)
    .join("\n")
}

/** Image `media` parts. Both webhook versions put them next to the text parts. */
function imagesFromParts(parts: Part[] | undefined): InboundImage[] {
  if (!parts) return []
  const images: InboundImage[] = []
  for (const part of parts) {
    if (part.type !== "media" || !part.url) continue
    if (part.mime_type && !part.mime_type.startsWith("image/")) continue
    images.push({ url: part.url, id: part.id ?? null, mimeType: part.mime_type ?? null })
  }
  return images
}

/** Non-image `media` parts (contact cards, files). */
function filesFromParts(parts: Part[] | undefined): InboundImage[] {
  return (parts ?? [])
    .filter((p) => p.type === "media" && p.url && !(p.mime_type ?? "").startsWith("image/"))
    .map((p) => ({ url: p.url!, id: p.id ?? null, mimeType: p.mime_type ?? (/\.vcf(\?|$)/i.test(p.filename ?? p.name ?? p.url ?? "") ? "text/vcard" : null) }))
}

export type InboundReaction = { eventId: string; chatId: string; messageId: string; type: string; from: string; at: string }

/** A Linq reaction.added (a tapback). Null for anything else, or a reaction StanOS made. */
export function parseReaction(body: unknown): InboundReaction | null {
  const p = body as { event_type?: string; event_id?: string; data?: { chat_id?: string; message_id?: string; reaction_type?: string; is_from_me?: boolean; from?: string; from_handle?: { handle?: string }; reacted_at?: string } }
  if (p?.event_type !== "reaction.added" || !p.data || p.data.is_from_me) return null
  const from = p.data.from_handle?.handle ?? p.data.from
  if (!p.event_id || !p.data.chat_id || !p.data.message_id || !p.data.reaction_type || !from) return null
  return { eventId: p.event_id, chatId: p.data.chat_id, messageId: p.data.message_id, type: p.data.reaction_type, from, at: p.data.reacted_at ?? new Date().toISOString() }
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
  const images = [...imagesFromParts(data.parts), ...imagesFromParts(data.message?.parts)]
  const files = [...filesFromParts(data.parts), ...filesFromParts(data.message?.parts)].filter((f, i, all) => all.findIndex((g) => g.url === f.url) === i)
  const seen = new Set<string>()
  return {
    kind: "message",
    message: {
      eventId,
      messageId,
      chatId,
      isGroup: Boolean(data.chat?.is_group ?? data.is_group),
      from,
      text,
      images: images.filter((image) => {
        if (seen.has(image.url)) return false
        seen.add(image.url)
        return true
      }),
      files,
      sentAt: data.sent_at ?? new Date().toISOString(),
    },
  }
}
