// Exports from X, TikTok, Snapchat, Telegram, WhatsApp and Discord. Formats drift between
// versions, so each parser looks for its data by key name rather than one exact path.

import type { Contact, Files } from "./types.ts"
import { contact } from "./types.ts"
import { e164, find, handle, iso, later, parseJson, csvObjects } from "./util.ts"

// ---- X (Twitter) archive: data/following.js, follower.js, direct-messages.js, account.js ----

/** "window.YTD.following.part0 = [...]" → the array. */
function ytd<T>(text: string): T[] {
  const i = text.indexOf("=")
  return (i >= 0 ? parseJson<T[]>(text.slice(i + 1).trim().replace(/;$/, "")) : null) ?? []
}

/**
 * X archives hold account ids, not handles. Handles are `id:<accountId>` until resolved
 * (X API users lookup, or an Apify X profile actor): see docs/4-ingestion.md.
 */
export function parseXArchive(files: Files): Contact[] {
  const out: Contact[] = []
  const x = (id: string, init: Partial<Contact>) => out.push(contact("x_export", { handles: [{ platform: "x", handle: `id:${id}` }], ...init }))
  let me: string | null = null
  for (const p of find(files, "account.js")) me = ytd<{ account: { accountId: string } }>(files.read(p))[0]?.account?.accountId ?? me
  for (const p of find(files, ".js").filter((p) => /(^|\/)following(-part\d+)?\.js$/.test(p))) for (const r of ytd<{ following: { accountId: string } }>(files.read(p))) x(r.following.accountId, { i_follow: true })
  for (const p of find(files, ".js").filter((p) => /(^|\/)follower(-part\d+)?\.js$/.test(p))) for (const r of ytd<{ follower: { accountId: string } }>(files.read(p))) x(r.follower.accountId, { follows_me: true })
  for (const p of find(files, ".js").filter((p) => /(^|\/)direct-messages(-part\d+)?\.js$/.test(p))) {
    for (const r of ytd<{ dmConversation: { conversationId: string; messages: { messageCreate?: { senderId: string; recipientId: string; createdAt: string } }[] } }>(files.read(p))) {
      const ids = r.dmConversation.conversationId.split("-")
      if (ids.length !== 2) continue // group DMs use a different id shape
      const other = ids.find((i) => i !== me) ?? ids[1]
      const msgs = r.dmConversation.messages.filter((m) => m.messageCreate)
      x(other, { dm_count: msgs.length, last_dm_at: msgs.reduce<string | null>((m, z) => later(m, iso(z.messageCreate!.createdAt)), null) })
    }
  }
  return out
}

// ---- TikTok "Download your data" (JSON) ----

/** Depth-first walk yielding [key, value] pairs. */
function* walk(o: unknown, key = ""): Generator<[string, unknown]> {
  yield [key, o]
  if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) yield* walk(v, k)
}

export function parseTikTok(files: Files): Contact[] {
  const out: Contact[] = []
  for (const p of find(files, ".json")) {
    const j = parseJson<unknown>(files.read(p))
    if (!j) continue
    for (const [k, v] of walk(j)) {
      if (Array.isArray(v) && v.length && typeof v[0] === "object" && v[0] && ("UserName" in v[0] || "userName" in v[0])) {
        const flag = /^Following$/i.test(k) ? { i_follow: true } : /^(FansList|Fans|Follower(s)?)$/i.test(k) ? { follows_me: true } : null
        if (!flag) continue
        for (const r of v as { UserName?: string; userName?: string; Date?: string }[]) {
          const u = r.UserName ?? r.userName
          if (u) out.push(contact("tiktok_export", { handles: [{ platform: "tiktok", handle: handle(u) }], ...flag, connected_on: r.Date ? iso(Date.parse(r.Date.replace(" ", "T") + "Z")) : null }))
        }
      }
      // "Chat History with someone:": [{Date, From, Content}]
      const chat = k.match(/^Chat History with (.+?):?$/i)
      if (chat && Array.isArray(v) && v.length) {
        const last = (v as { Date?: string }[]).reduce<string | null>((m, r) => later(m, r.Date ? iso(Date.parse(r.Date.replace(" ", "T") + "Z")) : null), null)
        out.push(contact("tiktok_export", { handles: [{ platform: "tiktok", handle: handle(chat[1]) }], dm_count: v.length, last_dm_at: last }))
      }
    }
  }
  return out
}

// ---- Snapchat "My Data": json/friends.json, json/chat_history.json ----

export function parseSnapchat(files: Files): Contact[] {
  const out: Contact[] = []
  for (const p of find(files, "friends.json")) {
    const j = parseJson<Record<string, { Username?: string; "Display Name"?: string; "Creation Timestamp"?: string }[]>>(files.read(p))
    for (const f of j?.Friends ?? []) {
      if (f.Username) out.push(contact("snapchat_export", { name: f["Display Name"] || null, handles: [{ platform: "snapchat", handle: handle(f.Username) }], i_follow: true, follows_me: true, connected_on: f["Creation Timestamp"] ? iso(Date.parse(f["Creation Timestamp"].replace(" UTC", "Z"))) : null }))
    }
  }
  for (const p of find(files, "chat_history.json")) {
    const j = parseJson<Record<string, { Created?: string }[]>>(files.read(p)) ?? {}
    for (const [user, msgs] of Object.entries(j)) {
      if (!Array.isArray(msgs) || /^(Received|Sent) /.test(user)) continue
      const last = msgs.reduce<string | null>((m, r) => later(m, r.Created ? iso(Date.parse(r.Created.replace(" UTC", "Z"))) : null), null)
      out.push(contact("snapchat_export", { handles: [{ platform: "snapchat", handle: handle(user) }], dm_count: msgs.length, last_dm_at: last }))
    }
  }
  return out
}

// ---- Telegram Desktop export: result.json ----

type TgChat = { name?: string; type?: string; id?: number; messages?: { type?: string; date?: string; from_id?: string }[] }

export function parseTelegram(files: Files, defaultCountry = "1"): Contact[] {
  const out: Contact[] = []
  for (const p of find(files, "result.json")) {
    const j = parseJson<{ personal_information?: { user_id?: number }; contacts?: { list?: { first_name?: string; last_name?: string; phone_number?: string }[] }; chats?: { list?: TgChat[] } }>(files.read(p))
    if (!j) continue
    for (const c of j.contacts?.list ?? []) {
      const phone = c.phone_number ? e164(c.phone_number, defaultCountry) : null
      const name = [c.first_name, c.last_name].filter(Boolean).join(" ") || null
      if (name || phone) out.push(contact("telegram_export", { name, phones: phone ? [phone] : [] }))
    }
    for (const chat of j.chats?.list ?? []) {
      if (chat.type !== "personal_chat" || !chat.name) continue
      const msgs = (chat.messages ?? []).filter((m) => m.type === "message")
      if (!msgs.length) continue
      out.push(contact("telegram_export", { name: chat.name, dm_count: msgs.length, last_dm_at: msgs.reduce<string | null>((m, r) => later(m, iso(r.date ? r.date + "Z" : null)), null) }))
    }
  }
  return out
}

// ---- WhatsApp "Export chat" (.txt, one per chat) ----

const WA_LINE = /^‎?\[?(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}),? (\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp]\.?[Mm]\.?)?)\]?(?: -|:)? ([^:]+?): /

function waDate(d: string, t: string): string | null {
  const [a, b, c] = d.split(/[./-]/).map(Number)
  const [y, mo, da] = a > 999 ? [a, b, c] : [c < 100 ? 2000 + c : c, a > 12 ? b : a, a > 12 ? a : b] // y-m-d, else m/d/y unless the first part can't be a month
  const m = t.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s?([AaPp])?/)
  if (!m) return null
  let h = +m[1]
  if (m[4]) h = (h % 12) + (/p/i.test(m[4]) ? 12 : 0)
  const date = new Date(Date.UTC(y, mo - 1, da, h, +m[2], +(m[3] ?? 0)))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** One chat export. `title` is the file name, e.g. "WhatsApp Chat with Priya Shah.txt". */
export function parseWhatsAppChat(text: string, title: string, selfName?: string): Contact[] {
  const counts = new Map<string, { n: number; last: string | null }>()
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(WA_LINE)
    if (!m) continue
    const who = m[3].replace(/^‪|‬$/g, "").trim()
    const c = counts.get(who) ?? { n: 0, last: null }
    c.n++; c.last = later(c.last, waDate(m[1], m[2]))
    counts.set(who, c)
  }
  const senders = [...counts.keys()].filter((s) => s !== selfName)
  // 1:1 chats only: the other side is named in the title (a contact name or a phone number).
  if (senders.length > 2 || !counts.size) return []
  // iOS exports are "_chat.txt" inside "WhatsApp Chat - Name/": the folder names the chat.
  // Without a usable title, the other person is the one sender who isn't the user.
  let chatWith = title.replace(/\.txt$/i, "").replace(/^WhatsApp Chat (with|-) /i, "").trim()
  if (!chatWith || /^_?chat$/i.test(chatWith)) {
    if (!selfName || senders.length !== 1) return []
    chatWith = senders[0]
  }
  const total = [...counts.values()].reduce((s, c) => s + c.n, 0)
  const last = [...counts.values()].reduce<string | null>((m, c) => later(m, c.last), null)
  const phone = e164(chatWith)
  return [contact("whatsapp_export", { name: phone ? null : chatWith, phones: phone ? [phone] : [], dm_count: total, last_dm_at: last })]
}

export function parseWhatsApp(files: Files, selfName?: string): Contact[] {
  return find(files, ".txt").filter((p) => /whatsapp chat/i.test(p) || /_chat\.txt$/i.test(p))
    .flatMap((p) => {
      const parts = p.split("/")
      const file = parts.pop()!
      const title = /^_chat\.txt$/i.test(file) && parts.length ? parts.pop()! : file
      return parseWhatsAppChat(files.read(p), title, selfName)
    })
}

// ---- Discord data package: messages/index.json + messages/c<id>/channel.json + messages.json ----

export function parseDiscord(files: Files): Contact[] {
  const out: Contact[] = []
  const index = find(files, "messages/index.json").map((p) => parseJson<Record<string, string | null>>(files.read(p)) ?? {})[0] ?? {}
  for (const p of find(files, "channel.json").filter((p) => /messages\/c?\d+\/channel\.json$/i.test(p))) {
    const ch = parseJson<{ id: string; type: number | string; recipients?: string[] }>(files.read(p))
    if (!ch || !(ch.type === 1 || ch.type === "DM")) continue
    const label = index[ch.id] ?? ""
    const name = label.match(/^Direct Message with (.+?)(?:#0)?$/)?.[1]
    if (!name) continue
    const dir = p.replace(/channel\.json$/i, "")
    const msgFile = files.list().find((f) => f === dir + "messages.json" || f === dir + "messages.csv")
    let count = 0, last: string | null = null
    // Newer packages have messages.json; older ones messages.csv (ID,Timestamp,Contents,Attachments).
    const msgs: { Timestamp?: string }[] = msgFile?.endsWith(".json")
      ? parseJson<{ Timestamp?: string }[]>(files.read(msgFile)) ?? []
      : msgFile ? csvObjects(files.read(msgFile), "Timestamp") : []
    count = msgs.length
    for (const m of msgs) last = later(last, m.Timestamp ? iso(m.Timestamp.replace(" ", "T")) : null)
    // The package has only the user's own messages, so this is "messages sent to them".
    out.push(contact("discord_export", { name, handles: [{ platform: "discord", handle: handle(name) }], dm_count: count, last_dm_at: last }))
  }
  return out
}
