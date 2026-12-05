// Per-site playbooks for the local web agent: which page to open, which of its own network
// responses carry the people, how to read them, and the screenshot fallback.
//
// The response patterns and extractors are structural (they look for user-shaped objects
// anywhere in the JSON) because they have not been checked against live signed-in responses.
// The screenshot fallback works regardless. Each run is logged, so a playbook that keeps
// falling back to screenshots shows up in the trajectory log and can be fixed.

import type { BrowserContext } from "playwright-core"
import { lumaContact } from "../luma.ts"
import { guestsFromOcr, ocrImage, type OcrLine } from "../screenshot.ts"
import type { Contact, Platform } from "../types.ts"
import { handle } from "../util.ts"
import { contact } from "../types.ts"
import { capture, logTrajectory, type CaptureOptions } from "./capture.ts"

export interface Playbook {
  site: string
  platform: Platform
  /** Pages this playbook reads. */
  urlPattern: RegExp
  /** The page's own data requests worth keeping. */
  responseMatch: RegExp[]
  scroll: number
  waitFor?: string
  extract(json: unknown): Contact[]
}

/** Every object in a JSON tree (depth-limited). */
function* objects(o: unknown, depth = 0): Generator<Record<string, any>> {
  if (!o || typeof o !== "object" || depth > 12) return
  if (!Array.isArray(o)) yield o as Record<string, any>
  for (const v of Object.values(o)) yield* objects(v, depth + 1)
}

const dedupe = (cs: Contact[]) => {
  const seen = new Set<string>()
  return cs.filter((c) => {
    const k = c.handles[0] ? `${c.handles[0].platform}:${c.handles[0].handle}` : `n:${c.name}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Luma users: `api_id` "usr-…" plus a name. */
export function extractLuma(json: unknown): Contact[] {
  const out: Contact[] = []
  for (const o of objects(json)) {
    if (typeof o.api_id === "string" && o.api_id.startsWith("usr-") && (o.name || o.first_name)) {
      out.push({ ...lumaContact(o), source: "browser" })
    }
  }
  return dedupe(out)
}

/** Instagram users: `username` with `full_name` (following lists, "followed by" social context). */
export function extractInstagram(json: unknown): Contact[] {
  const out: Contact[] = []
  for (const o of objects(json)) {
    if (typeof o.username === "string" && /^[a-z0-9._]{1,30}$/i.test(o.username) && "full_name" in o) {
      out.push(contact("browser", { name: (o.full_name as string) || null, handles: [{ platform: "instagram", handle: handle(o.username) }] }))
    }
  }
  return dedupe(out)
}

/** LinkedIn members: each one's public profile id (the slug in /in/<id>) with first and last name. */
export function extractLinkedIn(json: unknown): Contact[] {
  const out: Contact[] = []
  for (const o of objects(json)) {
    if (typeof o.publicIdentifier === "string" && (o.firstName || o.lastName)) {
      const first = typeof o.firstName === "string" ? o.firstName : o.firstName?.text
      const last = typeof o.lastName === "string" ? o.lastName : o.lastName?.text
      out.push(contact("browser", {
        name: [first, last].filter(Boolean).join(" ") || null,
        handles: [{ platform: "linkedin", handle: handle(o.publicIdentifier) }],
        role: typeof o.headline === "string" ? o.headline : o.headline?.text ?? null,
      }))
    }
  }
  return dedupe(out)
}

export const PLAYBOOKS: Playbook[] = [
  {
    site: "luma_guests",
    platform: "luma",
    urlPattern: /^https:\/\/(?:lu\.ma|luma\.com)\/[A-Za-z0-9-]+\/?$/,
    responseMatch: [/(?:lu\.ma|luma\.com)\/.*guest/i],
    scroll: 4,
    extract: extractLuma,
  },
  {
    site: "instagram_following",
    platform: "instagram",
    urlPattern: /^https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]+\/(?:following|followers)\/?$/,
    responseMatch: [/instagram\.com\/api\/v1\/friendships\//, /instagram\.com\/graphql\/query/],
    scroll: 6,
    extract: extractInstagram,
  },
  {
    site: "instagram_followed_by",
    platform: "instagram",
    urlPattern: /^https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]+\/?$/,
    responseMatch: [/instagram\.com\/api\/v1\/(?:users|friendships)\//, /instagram\.com\/graphql\/query/],
    scroll: 0,
    extract: extractInstagram,
  },
  {
    site: "linkedin_mutuals",
    platform: "linkedin",
    urlPattern: /^https:\/\/(?:www\.)?linkedin\.com\/search\/results\/people\/.*(?:connectionOf|network)=/,
    responseMatch: [/linkedin\.com\/voyager\/api\//],
    scroll: 3,
    extract: extractLinkedIn,
  },
]

export function playbookFor(url: string): Playbook | null {
  return PLAYBOOKS.find((p) => p.urlPattern.test(url)) ?? null
}

export interface PlaybookResult {
  site: string
  contacts: Contact[]
  via: "network" | "screenshot" | "none"
  ms: number
}

/**
 * Runs a playbook: network responses first; if they yield nobody, OCR the screenshots.
 * `ocr` is injectable for tests and for a vision model instead of Apple Vision.
 */
export async function runPlaybook(
  context: BrowserContext,
  url: string,
  opts: Partial<CaptureOptions> & { playbook?: Playbook; ocr?: (path: string) => Promise<OcrLine[]> } = {},
): Promise<PlaybookResult> {
  const pb = opts.playbook ?? playbookFor(url)
  if (!pb) throw new Error(`no playbook for ${url}`)
  const started = Date.now()
  const got = await capture(context, url, { ...opts, site: pb.site, match: pb.responseMatch, scroll: opts.scroll ?? pb.scroll, waitFor: pb.waitFor })
  let contacts = dedupe(got.responses.flatMap((r) => pb.extract(r.json)))
  let via: PlaybookResult["via"] = contacts.length ? "network" : "none"
  if (!contacts.length && got.screenshots.length) {
    const ocr = opts.ocr ?? ocrImage
    const lines = (await Promise.all(got.screenshots.map((p) => ocr(p)))).flat()
    contacts = guestsFromOcr(lines, pb.platform)
    if (contacts.length) via = "screenshot"
  }
  const result = { site: pb.site, contacts, via, ms: Date.now() - started }
  logTrajectory(opts, { at: new Date(started).toISOString(), site: pb.site, url, via, contacts: contacts.length, ms: result.ms })
  return result
}
