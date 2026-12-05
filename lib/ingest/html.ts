// Reading the data a public page already embeds: Next.js page data, JSON-LD and meta tags.

import { parseJson } from "./util.ts"

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
}

/** The page's `<script id="__NEXT_DATA__">` JSON, or null. */
export function nextData(html: string): any | null {
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
  return m ? parseJson(m[1]) : null
}

/** Every JSON-LD object on the page, with `@graph` and top-level arrays flattened. */
export function jsonLd(html: string): any[] {
  const out: any[] = []
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    const d = parseJson<any>(m[1].trim())
    if (!d) continue
    const items = Array.isArray(d) ? d : d["@graph"] ? d["@graph"] : [d]
    out.push(...items.filter((x: unknown) => x && typeof x === "object"))
  }
  return out
}

/** The first JSON-LD object whose @type is an Event subtype (Event, SocialEvent, BusinessEvent, ...). */
export function ldEvent(html: string): any | null {
  return jsonLd(html).find((x) => [x["@type"]].flat().some((t: unknown) => typeof t === "string" && /Event$/.test(t))) ?? null
}

/** `<meta property="og:title" content="...">` (or name=) values by key; the first one wins. */
export function meta(html: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of html.matchAll(/<meta\s+[^>]*>/g)) {
    const tag = m[0]
    const key = tag.match(/(?:property|name)="([^"]+)"/)?.[1]
    const content = tag.match(/content="([^"]*)"/)?.[1]
    if (key && content != null && !(key in out)) out[key] = decodeEntities(content)
  }
  return out
}

/** A JSON-LD organizer/performer (object, array, or string) as names and urls. */
export function ldParties(v: unknown): { name: string; url: string | null }[] {
  return [v].flat().flatMap((x: any) => {
    if (!x) return []
    if (typeof x === "string") return [{ name: decodeEntities(x), url: null }]
    return x.name ? [{ name: decodeEntities(String(x.name)), url: typeof x.url === "string" ? x.url : null }] : []
  })
}

/** A JSON-LD location as one line. */
export function ldPlace(loc: any): string | null {
  const l = Array.isArray(loc) ? loc[0] : loc
  if (!l) return null
  if (typeof l === "string") return l
  const a = l.address
  const addr = typeof a === "string" ? a : a ? [a.streetAddress, a.addressLocality, a.addressRegion].filter(Boolean).join(", ") : ""
  return [l.name, addr].filter(Boolean).join(", ") || l.url || null
}

export function isoOrNull(s: unknown): string | null {
  if (typeof s !== "string" || !s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
