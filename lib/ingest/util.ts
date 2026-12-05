// Small helpers shared by the parsers.

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import type { Files } from "./types.ts"

/** Files under a directory on disk (an unzipped export). */
export function dirFiles(root: string): Files {
  const all: string[] = []
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else all.push(relative(root, p).split(sep).join("/"))
    }
  }
  walk(root)
  return { list: () => all, read: (p) => readFileSync(join(root, p), "utf8") }
}

/** Files whose path ends with one of the suffixes (case-insensitive). */
export function find(files: Files, ...suffixes: string[]): string[] {
  const s = suffixes.map((x) => x.toLowerCase())
  return files.list().filter((p) => s.some((x) => p.toLowerCase().endsWith(x)))
}

/** Meta exports (Instagram, Facebook) write UTF-8 bytes as Latin-1 code points. */
export function metaText(s: string | null | undefined): string {
  if (!s) return ""
  if (!/[\u0080-ÿ]/.test(s)) return s
  try {
    const fixed = Buffer.from(s, "latin1").toString("utf8")
    return fixed.includes("�") ? s : fixed
  } catch {
    return s
  }
}

export function parseJson<T = unknown>(text: string): T | null {
  try { return JSON.parse(text) as T } catch { return null }
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = "", quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ",") { row.push(field); field = "" }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      row.push(field); rows.push(row); row = []; field = ""
    } else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((f) => f.trim() !== ""))
}

/** Rows as objects keyed by the header row, which is the first row containing `must`. */
export function csvObjects(text: string, must: string): Record<string, string>[] {
  const rows = parseCsv(text.replace(/^﻿/, ""))
  const h = rows.findIndex((r) => r.some((f) => f.trim().toLowerCase() === must.toLowerCase()))
  if (h < 0) return []
  const head = rows[h].map((f) => f.trim())
  return rows.slice(h + 1).map((r) => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? "").trim()])))
}

/** E.164, assuming North America for 10-digit numbers. Null if it can't be a phone number. */
export function e164(raw: string, defaultCountry = "1"): string | null {
  const plus = raw.trim().startsWith("+")
  const d = raw.replace(/\D/g, "")
  if (plus) return d.length >= 7 && d.length <= 15 && d[0] !== "0" ? `+${d}` : null
  if (d.length === 10) return `+${defaultCountry}${d}`
  if (d.length === 11 && d.startsWith("1")) return `+${d}`
  if (d.startsWith("00") && d.length >= 9) return `+${d.slice(2)}`
  return null
}

export function email(raw: string): string | null {
  const m = raw.trim().toLowerCase().replace(/^mailto:/, "").match(/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/)
  return m ? m[0] : null
}

/** "@Priya.Shah " → "priya.shah". */
export function handle(raw: string): string {
  return raw.trim().replace(/^@/, "").replace(/\/+$/, "").toLowerCase()
}

/** Handle from a profile URL on a known host, e.g. instagram.com/priya → priya. */
export function handleFromUrl(url: string): { platform: import("./types.ts").Platform; handle: string } | null {
  const m = url.trim().match(/^(?:https?:\/\/)?(?:www\.|m\.)?([a-z.]+)\/(?:_u\/|in\/|@)?([A-Za-z0-9._-]+)\/?(?:[?#].*)?$/i)
  if (!m) return null
  const host = m[1].toLowerCase(), h = handle(m[2])
  const platform = ({
    "instagram.com": "instagram", "x.com": "x", "twitter.com": "x", "linkedin.com": "linkedin",
    "tiktok.com": "tiktok", "facebook.com": "facebook", "threads.net": "threads", "threads.com": "threads",
    "github.com": "github", "bsky.app": "bluesky", "youtube.com": "youtube", "t.me": "telegram",
  } as const)[host as "x.com"]
  if (!platform || !h || ["p", "reel", "stories", "explore", "profile", "share"].includes(h)) return null
  return { platform, handle: h }
}

export function iso(msOrSeconds: number | string | null | undefined): string | null {
  if (msOrSeconds == null || msOrSeconds === "") return null
  const n = typeof msOrSeconds === "string" && /^\d+$/.test(msOrSeconds) ? Number(msOrSeconds) : msOrSeconds
  const d = typeof n === "number" ? new Date(n < 1e12 ? n * 1000 : n) : new Date(n)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function later(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return a > b ? a : b
}

/** Lowercase, accents and punctuation removed, single spaces. */
export function normName(name: string | null | undefined): string {
  return (name ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * A wall-clock time in an IANA zone ("America/Toronto") as UTC ISO. iCalendar's
 * DTSTART;TZID=America/Toronto:20261205T100000 means 10:00 in Toronto, not 10:00 UTC.
 * Unknown zones fall back to UTC.
 */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): string {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s)
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(guess))
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
    const asLocal = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
    const offset = asLocal - guess // the zone's offset at about that time
    const first = guess - offset
    // Re-check at the corrected instant, for times near a DST change.
    const parts2 = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(first))
    const get2 = (t: string) => Number(parts2.find((p) => p.type === t)?.value)
    const offset2 = Date.UTC(get2("year"), get2("month") - 1, get2("day"), get2("hour"), get2("minute"), get2("second")) - first
    return new Date(guess - offset2).toISOString()
  } catch {
    return new Date(guess).toISOString()
  }
}
