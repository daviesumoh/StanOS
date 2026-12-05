// RSS 2.0 and Atom feeds, free and public: Substack, Medium, YouTube channels, podcasts,
// blogs. Used for search_people's posted_within_days filter ("is this creator active?") and
// for topics in someone's recent posts. No dependencies; feeds are simple enough for regex.

import { decodeEntities } from "./html.ts"

export interface FeedItem {
  title: string
  link: string | null
  published: string | null
  author: string | null
}

export interface Feed {
  title: string | null
  link: string | null
  items: FeedItem[]
}

const cdata = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
const text = (s: string | undefined) => (s == null ? null : decodeEntities(cdata(s)).replace(/<[^>]+>/g, "").trim() || null)

function tag(xml: string, name: string): string | undefined {
  return xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1]
}

function date(s: string | null): string | null {
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function atomLink(xml: string): string | null {
  const links = [...xml.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1])
  const pick = links.find((a) => /rel="alternate"/.test(a)) ?? links.find((a) => !/rel=/.test(a)) ?? links[0]
  return pick?.match(/href="([^"]+)"/)?.[1] ?? null
}

export function parseFeed(xml: string): Feed {
  if (/<feed[\s>]/i.test(xml)) {
    const head = xml.split(/<entry[\s>]/i)[0]
    return {
      title: text(tag(head, "title")),
      link: atomLink(head),
      items: [...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)].map(([e]) => ({
        title: text(tag(e, "title")) ?? "",
        link: atomLink(e),
        published: date(text(tag(e, "published")) ?? text(tag(e, "updated"))),
        author: text(tag(tag(e, "author") ?? "", "name")),
      })),
    }
  }
  const channel = tag(xml, "channel") ?? xml
  const head = channel.split(/<item[\s>]/i)[0]
  return {
    title: text(tag(head, "title")),
    link: text(tag(head, "link")),
    items: [...channel.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([i]) => ({
      title: text(tag(i, "title")) ?? "",
      link: text(tag(i, "link")) ?? text(tag(i, "guid")),
      published: date(text(tag(i, "pubDate")) ?? text(tag(i, "dc:date"))),
      author: text(tag(i, "dc:creator")) ?? text(tag(i, "author")),
    })),
  }
}

/** Most recent item date, for posted_within_days. */
export function lastPostedAt(items: FeedItem[]): string | null {
  return items.map((i) => i.published).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null
}

export function postedWithin(items: FeedItem[], days: number, now = new Date()): boolean {
  const last = lastPostedAt(items)
  return last != null && now.getTime() - Date.parse(last) <= days * 86_400_000
}

export const feedUrl = {
  substack: (name: string) => `https://${name.replace(/^@/, "")}.substack.com/feed`,
  medium: (user: string) => `https://medium.com/feed/@${user.replace(/^@/, "")}`,
  youtube: (channelId: string) => `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
}

/** Feed URL for a known profile/publication URL, or null. Blogs: look for <link rel="alternate">. */
export function feedFor(url: string): string | null {
  const u = url.trim()
  let m = u.match(/^(?:https?:\/\/)?([a-z0-9-]+)\.substack\.com/i)
  if (m) return feedUrl.substack(m[1])
  m = u.match(/medium\.com\/@([A-Za-z0-9._-]+)/i)
  if (m) return feedUrl.medium(m[1])
  m = u.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,})/i)
  if (m) return feedUrl.youtube(m[1])
  return null
}

/** `<link rel="alternate" type="application/rss+xml" href=...>` on any web page. */
export function discoverFeeds(html: string, base?: string): string[] {
  return [...html.matchAll(/<link\b[^>]*type="application\/(?:rss|atom)\+xml"[^>]*>/gi)]
    .map((m) => m[0].match(/href="([^"]+)"/)?.[1])
    .filter((x): x is string => Boolean(x))
    .map((h) => (base ? new URL(h, base).toString() : h))
}
