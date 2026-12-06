// X Chat inbound: one long-lived GET /2/activity/stream (app bearer token, X_BEARER_TOKEN). Each
// line is a JSON event; chat.received ones are decrypted (lib/x/chat.ts) and handed to the gateway
// with the sender as "x:<id>". Reconnects with backoff; handleInbound dedupes redeliveries.

import type { LiveStore, Store } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"
import { decryptChatEvent, xChatReady } from "./chat"
import { xUser } from "./client"

type Stats = { started: boolean; connected: boolean; connects: number; events: number; handled: number; lastEventAt: string | null; lastError: string | null }
const gs = globalThis as unknown as { __stanosXChat?: Stats; __stanosXChatRunning?: boolean }
export const xChatStats: Stats = (gs.__stanosXChat ??= { started: false, connected: false, connects: 0, events: 0, handled: 0, lastEventAt: null, lastError: null })

export async function handleChatLine(store: LiveStore, line: string): Promise<boolean> {
  let body: unknown
  try { body = JSON.parse(line) } catch { return false }
  xChatStats.events++
  xChatStats.lastEventAt = new Date().toISOString()
  const m = await decryptChatEvent(body)
  if (!m) return false
  const from = `x:${m.senderId}`
  const known = await store.findUserByPhone(from)
  await handleInbound({
    store, deliveryId: `xc:${m.id}`, send: sendLinqMessage, group: createLinqGroup, now: new Date(),
    message: { eventId: `xc:${m.id}`, messageId: `xc:${m.id}`, chatId: `xc:${m.conversationId}`, isGroup: false, from, text: m.text, sentAt: new Date().toISOString() },
  })
  if (!known) {
    const u = await xUser(m.senderId)
    const user = await store.findUserByPhone(from)
    if (u && user) {
      if (!user.name) await store.renameUser(user.id, u.name.split(/\s+/)[0])
      if (!(await store.listHandles(user.person_id)).some((h) => h.platform === "x")) await store.setHandles(user.person_id, [...(await store.listHandles(user.person_id)), { platform: "x", handle: u.username.toLowerCase() }])
    }
  }
  xChatStats.handled++
  return true
}

export function startXChatStream(store: LiveStore): void {
  if (gs.__stanosXChatRunning || !xChatReady() || !process.env.X_BEARER_TOKEN) return
  gs.__stanosXChatRunning = true
  xChatStats.started = true
  let backoff = 2_000
  const run = async () => {
    for (;;) {
      try {
        const res = await fetch("https://api.x.com/2/activity/stream", { headers: { Authorization: `Bearer ${process.env.X_BEARER_TOKEN}` } })
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}: ${(await res.text()).slice(0, 160)}`)
        xChatStats.connected = true
        xChatStats.connects++
        backoff = 2_000
        console.log("[x-chat] stream connected")
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ""
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let i
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim()
            buf = buf.slice(i + 1)
            if (line) await handleChatLine(store, line).catch((e) => { xChatStats.lastError = (e as Error).message.slice(0, 200); console.warn(`[x-chat] ${(e as Error).message}`) })
          }
        }
        throw new Error("stream closed")
      } catch (e) {
        xChatStats.connected = false
        xChatStats.lastError = (e as Error).message.slice(0, 200)
        console.warn(`[x-chat] ${xChatStats.lastError}; reconnecting in ${backoff / 1000}s`)
        await new Promise((r) => setTimeout(r, backoff))
        backoff = Math.min(backoff * 2, 120_000)
      }
    }
  }
  void run()
}
