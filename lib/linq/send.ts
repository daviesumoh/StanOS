import { xOn } from "@/lib/x/enabled"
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
 * STANOS_SEND_ONLY_TO (comma-separated E.164 numbers): for live demos, Moot texts only these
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

async function optedIn(phone: string): Promise<boolean> {
  const store = getStore()
  const handle = imessageHandle(phone) ?? phone
  return Boolean(await store.findUserByPhone(phone) ?? await store.findUserByPhone(handle))
}

/** Allowlisted, or a person who already texted Moot and can finish sign-up. */
export async function recipientAllowed(phones: string[]): Promise<boolean> {
  for (const phone of phones) {
    if (!sendAllowed([phone]) && !(await optedIn(phone))) return false
  }
  return true
}

/**
 * POST /v3/messages. With no LINQ_API_KEY, returns a local id and does not
 * call Linq, so the gateway can be tested before the number is connected.
 */
export async function sendLinqMessage(to: string, text: string): Promise<SentMessage> {
  // An X user ("x:<id>") gets an X DM from @StanOS instead (lib/x).
  if (to.startsWith("x:")) {
    if (!xOn()) { console.warn(`[x] not sending to ${to}: X is turned off`); return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-${to}` } }
    if (!await recipientAllowed([to])) return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-${to}` }
    // Encrypted X Chat once its keys are set up (X's current DMs); classic DMs otherwise.
    const { xChatReady, xChatSend } = await import("@/lib/x/chat")
    if (xChatReady()) return xChatSend(to, text)
    const { xSend } = await import("@/lib/x/client")
    return xSend(to, text)
  }
  if (!await recipientAllowed([to])) {
    console.warn(`[linq] not sending to ${to}: not opted in and not in STANOS_SEND_ONLY_TO`)
    return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-${to}` }
  }
  // Each link in its own bubble, so iMessage shows its preview card (it only does for a link
  // that's alone in a message); the text around it goes in order between them.
  let last: SentMessage | null = null
  // One person's texts go out in order, even when two replies are being sent at once.
  const prev = queues.get(to) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(async () => {
    const parts = bubbles(text)
    let budget = 2500 // total pause per reply, so the webhook answers Linq well within 10 s
    for (const [i, part] of parts.entries()) {
      if (i) budget -= await beat(part, budget)
      try {
        last = await postLinq(to, part)
      } catch (error) {
        // After the first bubble the reply has reached them: a later failure must not make Linq
        // retry the whole reply (they'd get it twice). Log it and stop.
        if (!last) throw error
        console.error(`[linq] bubble ${i + 1}/${parts.length} to ${to} failed: ${String(error).slice(0, 160)}`)
        break
      }
    }
  })
  queues.set(to, run)
  try { await run } finally { if (queues.get(to) === run) queues.delete(to) }
  return last ?? postLinq(to, text)
}

const URL_IN_TEXT = /(?:https?:\/\/|mailto:)[^\s]*[^\s.,;:!?)\]"']/g

const MAX_BUBBLES = 6
const URL_RE_WHOLE = /^(?:https?:\/\/|mailto:)\S+$/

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
  // A long reply shouldn't become a burst of texts: past the cap, consecutive text parts are
  // joined, but a link always keeps its own bubble (its preview card).
  if (parts.length <= MAX_BUBBLES) return parts
  const isLink = (p: string) => URL_RE_WHOLE.test(p)
  const merged: string[] = []
  for (const p of parts) {
    const prevText = merged.length && !isLink(merged[merged.length - 1])
    if (merged.length >= MAX_BUBBLES && !isLink(p) && prevText) merged[merged.length - 1] += `\n\n${p}`
    else merged.push(p)
  }
  return merged
}

const queues = new Map<string, Promise<unknown>>()

/** A short beat before a bubble, as if typed, within what's left of the reply's budget. Returns ms waited. */
async function beat(text: string, budget: number): Promise<number> {
  if (!process.env.LINQ_API_KEY) return 0 // tests, local
  const ms = Math.max(0, Math.min(budget, 900, 250 + text.length * 4))
  if (ms) await new Promise((r) => setTimeout(r, ms))
  return ms
}

/** Moot's contact card, with a line of text, as one message (text part + media part). Linq only. */
export async function sendContactCard(to: string): Promise<void> {
  const key = process.env.LINQ_API_KEY
  if (!key || to.startsWith("x:") || !await recipientAllowed([to])) return
  const { CONTACT_CARD_TEXT, contactCardUrl } = await import("@/lib/linq/contact-card")
  const base = process.env.LINQ_API_BASE ?? "https://api.linqapp.com/api/partner"
  const prev = queues.get(to) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(async () => {
    const res = await fetch(`${base}/v3/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...fromLine(), to: [to], message: { parts: [{ type: "text", value: CONTACT_CARD_TEXT }, { type: "media", url: contactCardUrl() }] } }),
    })
    if (!res.ok) console.error(`[linq] contact card to ${to} failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
  })
  queues.set(to, run)
  await run
}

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
    if (!xOn()) { console.warn("[x] not opening an X group: X is turned off"); return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-x-group` } }
    // Everyone's on X: a group DM from @StanOS.
    const { xGroup } = await import("@/lib/x/client")
    return xGroup(phones, text)
  }
  if (onX.length) {
    // X off: the X members can't be told, so report no group and let the caller fall back.
    if (!xOn()) return { messageId: `blocked-${crypto.randomUUID()}`, chatId: `blocked-split-${phones.join("-")}` }
    // Mixed iMessage and X: no app has a group across both, so each person gets the intro on
    // their own app, with how to reach the others.
    const reach = await Promise.all(phones.map(async (p) => (p.startsWith("x:") ? `on X (x.com/i/user/${p.slice(2)})` : p)))
    for (const [i, p] of phones.entries()) {
      const others = phones.map((_, j) => j).filter((j) => j !== i).map((j) => reach[j]).join(", ")
      await sendLinqMessage(p, `${text}\nReach each other: ${others}`)
    }
    return { messageId: `split-${crypto.randomUUID()}`, chatId: `split-${phones.join("-")}` }
  }
  if (!await recipientAllowed(phones)) {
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
