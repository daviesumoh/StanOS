// The web side of StanOS cards: scan the QR → a page asks for first name and number → StanOS
// shows the offer on the page → YES → StanOS asks the named person over iMessage → the page
// shows their number once they say yes.
//
// Works for anyone, before the iMessage line can take texts from new people. The number typed on
// the page is unverified, so StanOS never texts it: the user is stored with a "web:" handle, and
// the typed number is kept only for later.

import { randomBytes } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, Store } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { e164 } from "@/lib/ingest/util.ts"
import { safeFirstName } from "@/lib/ranking/safe-text.ts"
import { network } from "@/lib/tools/network-data"
import { acceptCard, cardOwner, findCard, groupLink, joinGroup, offer } from "./cards"

type Session = { token: string; code: string; userId: string; typedPhone: string | null; answered: "yes" | "no" | null; offer: string; group?: { link: string | null; with: string } }
const DAY = 86_400_000
const getSession = (token: string) => cacheGet<Session>("card-web", token) ?? null
const save = (s: Session) => cacheSet("card-web", s.token, s, 7 * DAY)

export type JoinResult = { ok: true; token: string; offer: string; group?: { link: string | null; with: string } } | { ok: false; error: string }

/** A group card (lib/cards/cards.ts): the scanner joins and gets the link that starts the group from their phone. */
export async function joinGroupCard(store: LiveStore, code: string, input: { name?: string; phone?: string }, messenger: Messenger, now = new Date()): Promise<JoinResult> {
  const card = findCard(code)
  if (!card || !cardOwner(card) || card.kind !== "group") return { ok: false, error: "This code isn't active." }
  if (!card.armed) return { ok: false, error: "They haven't said yes yet. Try again in a minute." }
  const name = safeFirstName((input.name ?? "").trim(), "")
  if (!name || name.length > 30) return { ok: false, error: "What's your first name?" }
  const typedPhone = input.phone ? e164(input.phone) : null
  if (input.phone && !typedPhone) return { ok: false, error: "That number doesn't look right." }
  const token = randomBytes(16).toString("hex")
  const { user } = await store.createUser({ phone: `web:${token}` })
  await store.renameUser(user.id, name)
  const g = await joinGroup({ store, user: { ...user, name }, card, now, messenger })
  const owner = cardOwner(card)?.name?.split(/\s+/)[0] ?? "them"
  const other = network.people.find((p) => p.id === card.introTo)?.name?.split(/\s+/)[0] ?? "them"
  const group = { link: groupLink(card, name), with: `${owner} and ${other}` }
  save({ token, code: card.code, userId: user.id, typedPhone, answered: "yes", offer: g.text, group })
  return { ok: true, token, offer: g.text, group }
}

export async function joinCard(store: LiveStore, code: string, input: { name?: string; phone?: string }, now = new Date()): Promise<JoinResult> {
  const card = findCard(code)
  if (!card || !cardOwner(card)) return { ok: false, error: "This card isn't active." }
  if (card.kind === "group") return { ok: false, error: "This is a group code." }
  const name = safeFirstName((input.name ?? "").trim(), "")
  if (!name || name.length > 30) return { ok: false, error: "What's your first name?" }
  const typedPhone = input.phone ? e164(input.phone) : null
  if (input.phone && !typedPhone) return { ok: false, error: "That number doesn't look right." }
  const token = randomBytes(16).toString("hex")
  const { user } = await store.createUser({ phone: `web:${token}` })
  await store.renameUser(user.id, name)
  const text = offer(store, { ...user, name }, card, now)
  save({ token, code: card.code, userId: user.id, typedPhone, answered: null, offer: text })
  return { ok: true, token, offer: text }
}

export async function answerCard(store: LiveStore, token: string, yes: boolean, messenger: Messenger, now = new Date()): Promise<SessionView | { error: string }> {
  const s = getSession(token)
  if (!s) return { error: "This page expired. Scan the card again." }
  const user = await store.findUserById(s.userId)
  const card = findCard(s.code)
  if (!user || !card) return { error: "This page expired. Scan the card again." }
  if (!s.answered) {
    save({ ...s, answered: yes ? "yes" : "no" })
    if (yes) await acceptCard({ store, user, card, now, messenger })
  }
  return await view(store, token)
}

export type SessionView = {
  name: string | null
  offer: string
  answered: "yes" | "no" | null
  /** asking: waiting (or a private decline); connected: their number is below; closed: the owner said it won't happen; null before YES */
  status: "asking" | "connected" | "closed" | null
  contact: { name: string; phone: string } | null
}

/** What the page shows. A number appears only once its owner has agreed to share it. */
export async function view(store: LiveStore, token: string): Promise<SessionView | { error: string }> {
  const s = getSession(token)
  if (!s) return { error: "This page expired. Scan the card again." }
  const user = await store.findUserById(s.userId)
  const intro = await store.findIntro(`card-${s.code}-${s.userId}`)
  let status: SessionView["status"] = null
  let contact: SessionView["contact"] = null
  if (intro) {
    // The named person was told their answer stays private: a decline (or silence) only shows once
    // the card's owner chose to tell (relay "told"); until then the page still says "asking".
    const closed = intro.status === "declined" || intro.status === "expired" || intro.target_answer === "no"
    status = intro.status === "connected" ? "connected" : closed && intro.relay === "told" ? "closed" : "asking"
    if (status === "connected") {
      const target = network.users.find((u) => u.person_id === intro.target_id)
      const name = network.people.find((p) => p.id === intro.target_id)?.name ?? target?.name ?? "them"
      if (target?.phone && !target.phone.startsWith("web:")) contact = { name: safeFirstName(name), phone: target.phone }
    }
  }
  return { name: user?.name ?? null, offer: s.offer, answered: s.answered, status, contact }
}
