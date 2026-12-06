// Stan payment links by text.
//   "my stan is stan.store/luke"    → reads the store's products (lib/stan/store-page.ts)
//   "my stan"                       → lists them
//   "send Maya my coaching link"    → texts Maya a tracked checkout link; you're told when she opens it
// Only people already on StanOS can be texted (they texted the number first). The tracked link,
// /r/<code>, redirects to the product with ?ref=<code>; a sale from Zapier with that ref is credited
// back to the intro (lib/stan/stan.ts saleFromZapier → /api/stan/sale).

import { degreeOf } from "@/lib/policy/reach"
import { cacheGet, cacheSet } from "@/lib/cache"
import { publicUrl } from "@/lib/cards/cards"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { safeFirstName } from "@/lib/ranking/safe-text.ts"
import { network } from "@/lib/tools/network-data"
import { newLinkCode, trackedLink } from "./stan"
import { priceText, readStanStore, type StanProduct } from "./store-page"

const DAY = 86_400_000
export type StanStore = { username: string; products: StanProduct[]; at: string }
export type StanLink = {
  code: string; url: string; title: string; price: string
  creatorUserId: string; creatorPhone: string; creatorName: string
  targetPersonId: string; targetName: string
  introId: string | null; friendPersonId: string | null
  clicks: number; at: string
}

export const CONNECT_STAN = /^\s*(?:(?:connect|add|link)\s+)?(?:my\s+)?stan(?:\.store)?\s*(?:store\s*)?(?:is|:|=)?\s*(?:https?:\/\/)?(?:www\.)?(?:stan\.store\/)?@?([\w.-]{2,60})\/?\s*$|^\s*(?:https?:\/\/)?(?:www\.)?stan\.store\/([\w.-]{2,60})\/?\s*$/i
export const MY_STAN = /^\s*(?:my\s+stan(?:\s+store)?|my\s+(?:products|offers|links))\s*\??\s*$/i
export const SEND_LINK = /^\s*send\s+(?:(.+?)\s+(?:my|a|the)\s+(.*?)\s*link|(?:my|a|the)\s+(.*?)\s*link\s+to\s+(.+?))\s*[.!]?\s*$/i

export const stanStoreOf = (userId: string) => cacheGet<StanStore>("stan-store", userId)

function list(products: StanProduct[]): string {
  return products.map((p, i) => `${i + 1}. ${p.title}${priceText(p) ? ` (${priceText(p)})` : ""}`).join("\n")
}

/** Reads and remembers a user's store. Passing `store` also records it as their connected Stan account, so the Connect page agrees. */
export async function connectStan(user: UserRow, text: string, now: Date, store?: LiveStore): Promise<string> {
  const m = text.match(CONNECT_STAN)
  const username = (m?.[1] ?? m?.[2] ?? "").replace(/^@/, "")
  if (!username || /^(store|link|account|is)$/i.test(username)) return "Send your Stan link, like stan.store/yourname."
  let products: StanProduct[] | null
  try { products = await readStanStore(username) } catch { return "Stan didn't load just now. Try again in a minute?" }
  if (!products) return `I couldn't find stan.store/${username}. Check the spelling?`
  cacheSet("stan-store", user.id, { username, products, at: now.toISOString() } satisfies StanStore, 30 * DAY)
  if (store) await store.upsertAccount({ userId: user.id, provider: "stan", externalId: `https://stan.store/${username}` })
  if (!products.length) return `Found stan.store/${username}, but no products on it yet. Add one on Stan, then text "my stan is stan.store/${username}" again.`
  return `Got your Stan store (stan.store/${username}):\n${list(products)}\nAfter an intro, text "send Maya my ${products[0].title} link" and I'll send her a checkout link and tell you when she opens it.`
}

export function myStan(user: UserRow): string {
  const s = stanStoreOf(user.id)
  if (!s) return "Text your Stan link, like \"my stan is stan.store/yourname\", and I'll be able to send people your checkout links."
  return `Your Stan store (stan.store/${s.username}):\n${list(s.products)}`
}

/** Someone on StanOS by @handle or first name; people you've been introduced to come first. */
async function findRecipient(store: LiveStore, me: UserRow, who: string): Promise<{ personId: string; phone: string; name: string } | null> {
  const w = who.trim().replace(/^@/, "").toLowerCase()
  const onStanOS = async (pid: string) => {
    const u = await store.findUserByPersonId(pid) ?? network.users.find((x) => x.person_id === pid) ?? null
    return u?.phone && !u.phone.startsWith("web:") && u.phone !== me.phone ? u.phone : null
  }
  const nameOf = async (pid: string) => network.people.find((p) => p.id === pid)?.name ?? (await store.findUserByPersonId(pid))?.name ?? null
  const viaHandle = network.handles.find((h) => h.handle.toLowerCase() === w)?.person_id
  const met = []
  for (const i of (await store.listIntros()).filter((i) => i.status === "connected" && (i.user_id === me.id || i.target_id === me.person_id))) {
    met.push(i.target_id)
    met.push((await store.findUserById(i.user_id))?.person_id ?? null)
  }
  const candidates = [...new Set([...(viaHandle ? [viaHandle] : []), ...met.filter((p): p is string => Boolean(p) && p !== me.person_id), ...network.users.map((u) => u.person_id), ...(await store.snapshot()).users.map((u) => u.person_id)])]
  for (const pid of candidates) {
    if (pid === me.person_id) continue
    const name = await nameOf(pid)
    const hit = pid === viaHandle || (name && (name.toLowerCase() === w || name.split(/\s+/)[0].toLowerCase() === w))
    const phone = hit && (await degreeOf(me.id, pid, store)) === 1 ? await onStanOS(pid) : null
    if (phone) return { personId: pid, phone, name: name ?? who }
  }
  return null
}

function pickProduct(products: StanProduct[], what: string): StanProduct | null {
  const w = what.trim().toLowerCase().replace(/\b(stan|checkout|payment|booking|store)\b/g, "").trim()
  if (!w) return products.length === 1 ? products[0] : null
  return products.find((p) => p.title.toLowerCase() === w)
    ?? products.find((p) => p.title.toLowerCase().includes(w) || w.includes(p.title.toLowerCase()))
    ?? products.find((p) => w.split(/\s+/).some((word) => word.length > 3 && p.title.toLowerCase().includes(word)))
    ?? null
}

export async function sendStanLink(input: { store: LiveStore; user: UserRow; text: string; messenger: Messenger; now: Date }): Promise<string> {
  const m = input.text.match(SEND_LINK)
  const who = (m?.[1] ?? m?.[4] ?? "").trim()
  const what = (m?.[2] ?? m?.[3] ?? "").trim()
  const s = stanStoreOf(input.user.id)
  if (!s) return "First text your Stan link, like \"my stan is stan.store/yourname\"."
  if (!s.products.length) return "Your Stan store has no products yet."
  const product = pickProduct(s.products, what)
  if (!product) return `Which one?\n${list(s.products)}\nText "send ${who || "Maya"} my <name> link".`
  const to = await findRecipient(input.store, input.user, who)
  if (!to) return `I can only text people you're connected with on StanOS. Here's the link to send ${safeFirstName(who, "them")} yourself: ${product.url}`
  let intro = null
  for (const row of await input.store.listIntros()) {
    if (row.status !== "connected") continue
    if (row.user_id === input.user.id && row.target_id === to.personId) { intro = row; break }
    if (row.target_id === input.user.person_id && (await input.store.findUserById(row.user_id))?.person_id === to.personId) { intro = row; break }
  }
  const code = newLinkCode()
  const link: StanLink = {
    code, url: product.url, title: product.title, price: priceText(product),
    creatorUserId: input.user.id, creatorPhone: input.user.phone, creatorName: safeFirstName(input.user.name, "A friend"),
    targetPersonId: to.personId, targetName: safeFirstName(to.name, "them"),
    introId: intro?.id ?? null, friendPersonId: intro?.friend_id ?? null, clicks: 0, at: input.now.toISOString(),
  }
  cacheSet("stan-link", code, link, 180 * DAY)
  const url = trackedLink(publicUrl(), code)
  await input.messenger.send(to.phone, `${link.creatorName} sent you ${product.title}${link.price ? ` (${link.price})` : ""} on Stan: ${url}`)
  return `Sent ${link.targetName} your ${product.title} link. I'll tell you when they open it.`
}

/** /r/<code>: count the click, tell the creator the first time, and return where to go. */
export async function openStanLink(code: string, notify: (to: string, text: string) => Promise<unknown>): Promise<string | null> {
  const link = cacheGet<StanLink>("stan-link", code)
  if (!link) return null
  const first = link.clicks === 0
  cacheSet("stan-link", code, { ...link, clicks: link.clicks + 1 }, 180 * DAY)
  if (first) await notify(link.creatorPhone, `${link.targetName} just opened your ${link.title} link.`).catch(() => undefined)
  const u = new URL(link.url)
  u.searchParams.set("ref", code)
  return u.toString()
}
