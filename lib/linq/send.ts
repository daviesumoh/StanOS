import { getStore } from "@/lib/db/memory"
import { imessageHandle, parseTeam } from "@/lib/demo/team.ts"
import { configuredLine } from "@/lib/linq/number"

/** Always send from +1 (949) 232-2007 unless STANOS_NUMBER or LINQ_FROM names another line. */
function fromLine(): { from: string } {
  return { from: configuredLine() }
}

export type SentMessage = {
  messageId: string
  chatId: string
}

/**
 * STANOS_SEND_ONLY_TO (comma-separated E.164 numbers): for live demos, StanOS texts only these
 * numbers. Anyone else (seed people have made-up numbers that may be real) is never contacted.
 * Someone who already texted the number is opted in and can be replied to either way.
 */
export function sendAllowed(phones: string[]): boolean {
  // Numbers or iMessage emails; emails compare without case. With STANOS_DEMO_TEAM and no
  // explicit list, only the team's handles are allowed.
  let only = (process.env.STANOS_SEND_ONLY_TO ?? "").split(",").map((p) => p.trim().toLowerCase()).filter(Boolean)
  if (!only.length && process.env.STANOS_DEMO_TEAM) {
    const team = parseTeam(process.env.STANOS_DEMO_TEAM)
    only = (["luke", "rohan", "davies"] as const).map((k) => imessageHandle(team[k])).filter((h): h is string => Boolean(h))
  }
  return only.length === 0 || phones.every((p) => only.includes(p.toLowerCase()))
}

function optedIn(phone: string): boolean {
  const store = getStore()
  const handle = imessageHandle(phone) ?? phone
  return Boolean(store.findUserByPhone(phone) ?? store.findUserByPhone(handle))
}

/** Allowlisted, or a person who already texted StanOS and can finish sign-up. */
export function recipientAllowed(phones: string[]): boolean {
  return phones.every((phone) => sendAllowed([phone]) || optedIn(phone))
}

/**
 * POST /v3/messages. With no LINQ_API_KEY, returns a local id and does not
 * call Linq, so the gateway can be tested before the number is connected.
 */
export async function sendLinqMessage(to: string, text: string): Promise<SentMessage> {
  // An X user ("x:<id>") gets an X DM from @StanOS instead (lib/x).
  if (to.startsWith("x:")) {
    if (!recipientAllowed([to])) return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-${to}` }
    // Encrypted X Chat once its keys are set up (X's current DMs); classic DMs otherwise.
    const { xChatReady, xChatSend } = await import("@/lib/x/chat")
    if (xChatReady()) return xChatSend(to, text)
    const { xSend } = await import("@/lib/x/client")
    return xSend(to, text)
  }
  if (!recipientAllowed([to])) {
    console.warn(`[linq] not sending to ${to}: not opted in and not in STANOS_SEND_ONLY_TO`)
    return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-${to}` }
  }
  // Each link in its own bubble, so iMessage shows its preview card (it only does for a link
  // that's alone in a message); the text around it goes in order between them.
  let last: SentMessage | null = null
  for (const [i, part] of bubbles(text).entries()) {
    if (i) await beat(part)
    last = await postLinq(to, part)
  }
  return last ?? postLinq(to, text)
}

const URL_IN_TEXT = /(?:https?:\/\/|mailto:)[^\s]*[^\s.,;:!?)\]"']/g

const MAX_BUBBLES = 6

/**
 * How a reply is texted, like a person would: each paragraph (blank-line separated) is its own
 * message, and each link is alone so iMessage shows its preview card.
 * "Card: https://a\nPhoto: https://b. Enjoy" → ["Card:", "https://a", "Photo:", "https://b", ". Enjoy"].
 */
export function bubbles(text: string): string[] {
  const out: string[] = []
  for (const para of text.split(/\n\s*\n/)) {
    let at = 0
    for (const m of para.matchAll(URL_IN_TEXT)) {
      out.push(para.slice(at, m.index!).trim(), m[0])
      at = m.index! + m[0].length
    }
    out.push(para.slice(at).replace(/^[.,;!?\s]+(?=\S)/, "").trim())
  }
  const parts = out.filter((p) => p && !/^[.,;:!?\s]+$/.test(p))
  // A long reply shouldn't become a burst of texts: past the cap, the rest stays together.
  return parts.length > MAX_BUBBLES ? [...parts.slice(0, MAX_BUBBLES - 1), parts.slice(MAX_BUBBLES - 1).join("\n\n")] : parts
}

/** A beat between bubbles, as if typed; skipped without a Linq key (tests, local). */
const beat = (text: string) => (process.env.LINQ_API_KEY ? new Promise((r) => setTimeout(r, Math.min(1500, 350 + text.length * 8))) : Promise.resolve())

async function postLinq(to: string, text: string): Promise<SentMessage> {
  const key = process.env.LINQ_API_KEY
  if (!key) {
    return { messageId: `local-${crypto.randomUUID()}`, chatId: `local-${to}` }
  }

  const base = process.env.LINQ_API_BASE ?? "https://api.linqapp.com/api/partner"
  const res = await fetch(`${base}/v3/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...fromLine(),
      to: [to],
      message: { parts: [{ type: "text", value: text }] },
    }),
  })
  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`Linq send failed (${res.status}): ${detail.slice(0, 300)}`)
  }
  const json = (await res.json()) as {
    id?: string
    chat_id?: string
    chat?: { id?: string }
    message?: { id?: string }
    data?: { id?: string; chat?: { id?: string } }
  }
  const messageId = json.message?.id ?? json.data?.id ?? json.id
  const chatId = json.chat?.id ?? json.chat_id ?? json.data?.chat?.id
  if (!messageId || !chatId) throw new Error("Linq send response did not include a message id and chat id")
  return { messageId, chatId }
}

/** POST /v3/messages with several recipients opens the group intro and selects a sending line. */
export async function createLinqGroup(phones: string[], text: string): Promise<SentMessage> {
  const onX = phones.filter((p) => p.startsWith("x:"))
  if (onX.length === phones.length) {
    // Everyone's on X: a group DM from @StanOS.
    const { xGroup } = await import("@/lib/x/client")
    return xGroup(phones, text)
  }
  if (onX.length) {
    // Mixed iMessage and X: no app has a group across both, so each person gets the intro on
    // their own app, with how to reach the others.
    const reach = await Promise.all(phones.map(async (p) => (p.startsWith("x:") ? `on X (x.com/i/user/${p.slice(2)})` : p)))
    for (const [i, p] of phones.entries()) {
      const others = phones.map((_, j) => j).filter((j) => j !== i).map((j) => reach[j]).join(", ")
      await sendLinqMessage(p, `${text}\nReach each other: ${others}`)
    }
    return { messageId: `split-${crypto.randomUUID()}`, chatId: `split-${phones.join("-")}` }
  }
  if (!recipientAllowed(phones)) {
    console.warn(`[linq] not opening a group with ${phones.join(", ")}: not all opted in or in STANOS_SEND_ONLY_TO`)
    return { messageId: `blocked-group-${crypto.randomUUID()}`, chatId: `blocked-group-${phones.join("-")}` }
  }
  const key = process.env.LINQ_API_KEY
  if (!key) {
    return { messageId: `local-group-${crypto.randomUUID()}`, chatId: `local-group-${phones.join("-")}` }
  }
  const base = process.env.LINQ_API_BASE ?? "https://api.linqapp.com/api/partner"
  const res = await fetch(`${base}/v3/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...fromLine(),
      to: phones,
      message: { parts: [{ type: "text", value: text }] },
    }),
  })
  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`Linq group failed (${res.status}): ${detail.slice(0, 300)}`)
  }
  const json = (await res.json()) as {
    id?: string
    chat_id?: string
    chat?: { id?: string }
    message?: { id?: string }
    data?: { id?: string; chat?: { id?: string } }
  }
  const messageId = json.message?.id ?? json.data?.id ?? json.id ?? `local-group-${crypto.randomUUID()}`
  const chatId = json.chat?.id ?? json.chat_id ?? json.data?.chat?.id ?? json.id
  if (!chatId) throw new Error("Linq group response did not include a chat id")
  return { messageId, chatId }
}
