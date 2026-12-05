// Per-site playbooks for the local web agent: which page to open, which of its own network
// responses carry the people, how to read them, and the screenshot fallback.
//
// Event pages the user sends us (Luma). Instagram "Followed by" and LinkedIn mutuals are read by
// Kernel's hosted browser instead (Davies, #1 task 10), not by this local agent; until then they
// come from exports or a screenshot the user takes (lib/ingest/screenshot.ts).
//
// The response patterns and extractors are structural (they look for user-shaped objects
// anywhere in the JSON) because they have not been checked against live signed-in responses.
// The screenshot fallback works regardless. Each run is logged, so a playbook that keeps
// falling back to screenshots shows up in the trajectory log and can be fixed.

import type { BrowserContext } from "playwright-core"
import { lumaContact } from "../luma.ts"
import { guestsFromOcr, ocrImage, type OcrLine } from "../screenshot.ts"
import type { Contact, Platform } from "../types.ts"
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

export const PLAYBOOKS: Playbook[] = [
  {
    site: "luma_guests",
    platform: "luma",
    urlPattern: /^https:\/\/(?:lu\.ma|luma\.com)\/[A-Za-z0-9-]+\/?$/,
    responseMatch: [/(?:lu\.ma|luma\.com)\/.*guest/i],
    scroll: 4,
    extract: extractLuma,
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
    // Each screenshot has its own coordinates, so match names to handles within one image.
    const perShot = await Promise.all(got.screenshots.map((p) => ocr(p)))
    contacts = dedupe(perShot.flatMap((lines) => guestsFromOcr(lines, pb.platform)))
    if (contacts.length) via = "screenshot"
  }
  const result = { site: pb.site, contacts, via, ms: Date.now() - started }
  logTrajectory(opts, { at: new Date(started).toISOString(), site: pb.site, url, via, contacts: contacts.length, ms: result.ms })
  return result
}
