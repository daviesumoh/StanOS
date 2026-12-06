// Offerings (id, title, price, link) read from a creator's public Stan store page for get_offerings and the
// Connections page. The payment-link flow reads the same page in store-page.ts. Stan has no
// public API, but the page ships its products as data: type, title, price and slug.

import { createHash } from "node:crypto"
import { cacheGet, cacheSet, HOUR } from "@/lib/cache"
import type { Offering } from "@/lib/tools/types"

const TYPES: Record<string, string> = {
  "digital-download": "product", fulfillment: "product", "lead-magnet": "product",
  course: "course", meeting: "booking", webinar: "booking", community: "membership", membership: "membership",
}

type Page = { type?: string; slug?: string; status?: number; data?: { product?: { title?: string; price?: { amount?: number; sale_amount?: number | null } } } }

/** "stan.store/name", "@name" or a full link → "https://stan.store/name", or null if it isn't a store. */
export function storeUrl(input: string): string | null {
  const text = input.trim()
  if (/^@?[A-Za-z0-9_.-]{2,40}$/.test(text)) return `https://stan.store/${text.replace(/^@/, "")}`
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (!/^(www\.)?stan\.store$/i.test(url.hostname)) return null
    const username = url.pathname.split("/").filter(Boolean)[0]
    return username && /^[A-Za-z0-9_.-]+$/.test(username) ? `https://stan.store/${username}` : null
  } catch {
    return null
  }
}

export function parseStorePage(html: string, store: string): Offering[] {
  const payload = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map((match) => { try { return JSON.parse(`"${match[1]}"`) as string } catch { return "" } })
    .join("")
  const start = payload.indexOf('"pages":[')
  if (start < 0) return []
  let pages: Page[]
  try {
    pages = JSON.parse(balanced(payload, start + 8)) as Page[]
  } catch {
    return []
  }
  const seen = new Set<string>()
  return pages.flatMap((page) => {
    const type = TYPES[page.type ?? ""]
    const title = page.data?.product?.title?.trim()
    if (!type || !title || !page.slug || page.slug === "$undefined" || page.status !== 2 || /\[.*\]/.test(title)) return []
    const url = `${store}/p/${page.slug}`
    if (seen.has(url)) return []
    seen.add(url)
    const price = page.data?.product?.price
    const amount = price?.sale_amount && price.sale_amount > 0 ? price.sale_amount : price?.amount ?? 0
    return [{ id: stableId(url), title, type, price_cents: Math.round(Number(amount) * 100), url }]
  })
}

export type StoreRead = { ok: true; offerings: Offering[] } | { ok: false; reason: "not_found" | "unreachable" }

export async function readStore(store: string, fetchImpl: typeof fetch = fetch): Promise<StoreRead> {
  const hit = cacheGet<Offering[]>("stan-offerings", store)
  if (hit) return { ok: true, offerings: hit }
  try {
    const response = await fetchImpl(store, { headers: { "user-agent": "Mozilla/5.0 (StanOS)" }, signal: AbortSignal.timeout(8000) })
    if (response.status === 404) return { ok: false, reason: "not_found" }
    if (!response.ok) return { ok: false, reason: "unreachable" }
    const offerings = parseStorePage(await response.text(), store)
    cacheSet("stan-offerings", store, offerings, HOUR)
    return { ok: true, offerings }
  } catch {
    return { ok: false, reason: "unreachable" }
  }
}

function balanced(text: string, from: number): string {
  let depth = 0
  let quoted = false
  for (let i = from; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === "\\") i++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === "[" || char === "{") depth++
    else if (char === "]" || char === "}") {
      depth--
      if (depth === 0) return text.slice(from, i + 1)
    }
  }
  throw new Error("unbalanced")
}

function stableId(text: string) {
  const h = createHash("sha256").update(text).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
