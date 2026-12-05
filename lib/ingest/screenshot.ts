// Screenshots as the universal fallback: a guest list, Instagram "Followed by", LinkedIn
// mutuals. OCR runs locally and free on macOS (Apple Vision via scripts/ocr.swift); a vision
// model can replace ocrImage later with the same output. guestsFromOcr is the pure part.

import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Contact } from "./types.ts"
import { handle } from "./util.ts"
import { contact } from "./types.ts"

export interface OcrLine {
  text: string
  x: number
  y: number
  w: number
  h: number
  confidence?: number
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "ocr.swift")

/** Runs Apple Vision OCR on an image. macOS only. */
export function ocrImage(path: string, timeoutMs = 60_000): Promise<OcrLine[]> {
  if (process.platform !== "darwin") {
    return Promise.reject(new Error("ocrImage needs macOS (Apple Vision). Elsewhere, send the image to a vision model."))
  }
  return new Promise((resolve, reject) => {
    execFile("swift", [SCRIPT, path], { timeout: timeoutMs, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`ocr failed: ${stderr || err.message}`))
      try { resolve(JSON.parse(stdout) as OcrLine[]) } catch (e) { reject(e) }
    })
  })
}

// UI text that appears next to names on guest lists and follower screens.
const CHROME = new RegExp(
  "^(?:" + [
    "going", "went", "attending", "registered", "approved", "pending", "waitlist(?:ed)?", "invited", "maybe",
    "host(?:s|ed by)?", "co-?host", "guests?", "attendees", "see all", "show all", "view all", "more",
    "message", "follow(?:ing|ers)?", "follow back", "followed by", "remove", "connect", "pending",
    "mutual(?: connections?)?", "\\d+(?:st|nd|rd|th)", "1st", "2nd", "3rd\\+?", "suggested(?: for you)?",
    "search", "cancel", "done", "close", "back", "share", "rsvp", "yes", "no", "you",
  ].join("|") + ")$",
  "i",
)
const COUNT = /^[+\d,.\s]+[km]?\s*(?:others?|more|guests?|going|followers?|following|mutual.*|connections?)?$/i
const TIME = /^(?:\d{1,2}:\d{2}\s*(?:am|pm)?|\d+\s*[smhdw]|today|yesterday|now|\w{3}\s+\d{1,2}(?:,\s*\d{4})?)$/i
const STATUS_BAR = /^(?:\d{1,2}:\d{2}|lte|5g|4g|wi-?fi|\d{1,3}%)$/i

/** "Followed by priya.shah, noor and 12 others" → ["priya.shah", "noor"]. */
function followedBy(text: string): string[] | null {
  const m = text.match(/^followed by\s+(.+?)(?:,?\s+and\s+\d+\s+others?)?\.?$/i)
  if (!m) return null
  return m[1].split(/\s*,\s*|\s+and\s+/).map((s) => s.trim()).filter(Boolean)
}

function looksLikeName(s: string): boolean {
  if (s.length < 2 || s.length > 40) return false
  if (!/\p{L}/u.test(s)) return false
  if (/[{}<>|=_]/.test(s) && !/^@?[\w.]+$/.test(s)) return false
  const words = s.split(/\s+/)
  return words.length <= 5
}

const HANDLE = /^@?([a-z0-9._]{2,30})$/i

/**
 * Names and handles from OCR lines of a people-list screenshot. Lines that sit on the same row
 * (a display name with an @handle beside or just under it) become one person.
 */
export function guestsFromOcr(lines: OcrLine[], platform: Contact["handles"][number]["platform"] = "instagram"): Contact[] {
  const people: Contact[] = []
  const seen = new Set<string>()
  const push = (name: string | null, h: string | null): boolean => {
    const key = (h ?? name ?? "").toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    people.push(contact("screenshot", { name, handles: h ? [{ platform, handle: handle(h) }] : [] }))
    return true
  }

  const kept = lines
    .map((l) => ({ ...l, text: l.text.replace(/[•·✓✔︎]/g, " ").replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text && !STATUS_BAR.test(l.text))

  let lastNameLine = -1
  for (let i = 0; i < kept.length; i++) {
    const t = kept[i].text
    const fb = followedBy(t)
    if (fb) { fb.forEach((h) => (HANDLE.test(h) && !h.includes(" ") ? push(null, h) : push(h, null))); continue }
    if (CHROME.test(t) || COUNT.test(t) || TIME.test(t) || !looksLikeName(t)) continue

    const isHandle = t.startsWith("@") || (HANDLE.test(t) && /[._\d]/.test(t) && t === t.toLowerCase())
    if (isHandle) {
      // A handle just under a display name belongs to it, even with a badge line ("Going",
      // "Host") between them: at most two lines and a short vertical gap apart.
      const prev = people.at(-1)
      const close = prev && prev.handles.length === 0 && prev.name && lastNameLine >= 0 &&
        i - lastNameLine <= 2 && kept[i].y - kept[lastNameLine].y < 5 * Math.max(kept[i].h, 0.01)
      if (close) {
        prev!.handles.push({ platform, handle: handle(t) })
        seen.add(handle(t))
      } else push(null, t)
    } else {
      // A repeated name (overlapping scroll screenshots) is dropped, and must not become the
      // anchor for the next handle, or that handle lands on the previous person.
      lastNameLine = push(t, null) ? i : -1
    }
  }
  return people
}
