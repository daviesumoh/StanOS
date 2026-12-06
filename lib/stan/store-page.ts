// A creator's Stan store from its public page (stan.store/<username>). Stan has no public API we
// could find (Dec 2026), but the page embeds each product (title, type, price, page slug) in its
// Next.js payload, and stan.store/<username>/p/<slug> is that product's checkout page.

export interface StanProduct {
  title: string
  type: string
  price_cents: number | null
  currency: string
  url: string
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/** The page's embedded payload, decoded: the self.__next_f.push([1,"…"]) strings, joined. */
function payload(html: string): string {
  const parts: string[] = []
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { parts.push(JSON.parse(m[1]) as string) } catch { /* skip a chunk that doesn't decode */ }
  }
  return parts.join("")
}

export function parseStanStore(html: string, username: string): StanProduct[] {
  const text = payload(html) || html
  const out: StanProduct[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(/"slug":"([^"]+)","type":"([\w-]+)","order":\d+,"status":(\d+),"data":\{/g)) {
    const [, slug, type] = m
    // Link products have no page of their own (slug "$undefined"); several can share that slug.
    const linkOnly = slug.startsWith("$")
    if (!linkOnly && seen.has(slug)) continue
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 6000)
    const product = after.indexOf('"product":{')
    if (product < 0) continue
    const p = after.slice(product, product + 4000)
    const title = p.match(/"title":"((?:[^"\\]|\\.)*)"/)?.[1]
    if (!title) continue
    const amount = p.match(/"price":\{"amount":([\d.]+)/)?.[1]
    const currency = p.match(/"price":\{[^}]*"currency":"(\w+)"/)?.[1] ?? "USD"
    // Only this product's own link (the window can run into the next product), and only http(s).
    const own = p.slice(0, (p.indexOf('"slug":"', 1) + 1 || p.length + 1) - 1)
    const raw = linkOnly ? own.match(/"link":\{"url":"((?:[^"\\]|\\.)*)"/)?.[1] : null
    const external = raw && /^https?:\/\//i.test(raw) ? raw : null
    if (linkOnly && !external) continue // nothing to send someone to
    if (linkOnly ? seen.has(`link:${external}`) : false) continue
    seen.add(linkOnly ? `link:${external}` : slug)
    out.push({
      title: JSON.parse(`"${title}"`) as string,
      type,
      price_cents: amount ? Math.round(Number(amount) * 100) : null,
      currency: currency.toUpperCase(),
      url: external ?? `https://stan.store/${encodeURIComponent(username)}/p/${encodeURIComponent(slug)}`,
    })
  }
  return out
}

/** Products on stan.store/<username>. Null when the store doesn't exist. */
export async function readStanStore(username: string, f: Fetch = fetch as unknown as Fetch): Promise<StanProduct[] | null> {
  const u = username.replace(/^@/, "").trim()
  if (!/^[\w.-]{1,60}$/.test(u)) return null
  const res = await f(`https://stan.store/${encodeURIComponent(u)}`, { headers: { "User-Agent": "Mozilla/5.0 (StanOS)" } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`stan.store ${res.status}`)
  return parseStanStore(await res.text(), u)
}

export const priceText = (p: StanProduct) =>
  p.price_cents == null ? "" : p.price_cents === 0 ? "free" : `${p.currency === "USD" ? "$" : ""}${(p.price_cents / 100).toFixed(2).replace(/\.00$/, "")}${p.currency === "USD" ? "" : ` ${p.currency}`}`
