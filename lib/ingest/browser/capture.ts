// A local web agent for pages the user can already see while signed in: a Luma guest list,
// Instagram "Followed by", LinkedIn mutuals (issue #1 task 10, without Kernel).
//
// It drives the user's installed Google Chrome with a dedicated StanOS profile that they sign
// into once. Two ways to read a page:
//   1. Network: keep the JSON responses the page itself loaded (the data behind what's shown).
//   2. Screenshots: one per scroll step, for OCR when no response matches.
//
// It is the user's own browser at human pace: one tab, randomized pauses, a minimum gap
// between page loads. No stealth plugins, fingerprint changes, CAPTCHA solving, proxies or
// extra accounts. If a site asks for verification, the user handles it in the window.

import { appendFileSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { BrowserContext, Page, Response } from "playwright-core"

export interface CaptureOptions {
  /** Keep JSON responses whose URL matches one of these. */
  match: RegExp[]
  /** CSS selector to wait for before reading. */
  waitFor?: string
  /** Scroll steps (each followed by a pause and a screenshot). Default 0. */
  scroll?: number
  /** Take screenshots. Default true. */
  screenshots?: boolean
  /** Where screenshots go. Default ~/.stanos/captures. */
  outDir?: string
  /** Pause range in ms between steps. Default 800–2500. */
  pace?: { min: number; max: number }
  /** Minimum ms between page loads across captures. Default 4000. */
  minGapMs?: number
  /** Trajectory log (JSON lines). Default ~/.stanos/trajectories.jsonl; null to skip. */
  log?: string | null
  /** Site label for the log. */
  site?: string
  /** Navigation timeout. Default 30 s. */
  timeoutMs?: number
}

export interface CapturedResponse {
  url: string
  status: number
  json: unknown
}

export interface Captured {
  url: string
  responses: CapturedResponse[]
  screenshots: string[]
  ms: number
}

export const STANOS_DIR = join(homedir(), ".stanos")

/**
 * Opens Chrome with the StanOS profile (persistent, so sign-ins stay). Headed by default: the
 * user can see what it does and sign in when asked.
 */
export async function openBrowser(opts: { profileDir?: string; headless?: boolean } = {}): Promise<BrowserContext> {
  const { chromium } = await import("playwright-core")
  const dir = opts.profileDir ?? join(STANOS_DIR, "chrome-profile")
  mkdirSync(dir, { recursive: true })
  return chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: opts.headless ?? false,
    viewport: { width: 1280, height: 900 },
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const between = (min: number, max: number) => min + Math.random() * (max - min)

// One capture at a time, process-wide, with a gap between page loads.
let queue: Promise<unknown> = Promise.resolve()
let lastLoad = 0

export function capture(context: BrowserContext, url: string, opts: CaptureOptions): Promise<Captured> {
  const run = queue.then(() => captureNow(context, url, opts))
  queue = run.catch(() => undefined)
  return run
}

async function captureNow(context: BrowserContext, url: string, opts: CaptureOptions): Promise<Captured> {
  const pace = opts.pace ?? { min: 800, max: 2500 }
  const gap = opts.minGapMs ?? 4000
  const wait = lastLoad + gap - Date.now()
  if (wait > 0) await sleep(wait)

  const started = Date.now()
  const page: Page = context.pages()[0] ?? (await context.newPage())
  const responses: CapturedResponse[] = []
  const pending: Promise<void>[] = []
  const onResponse = (res: Response) => {
    if (!opts.match.some((re) => re.test(res.url()))) return
    const ct = res.headers()["content-type"] ?? ""
    if (!ct.includes("json")) return
    pending.push(
      res.json().then(
        (json) => { responses.push({ url: res.url(), status: res.status(), json }) },
        () => undefined, // bodies of redirects or aborted requests can't be read
      ),
    )
  }
  page.on("response", onResponse)

  const shots: string[] = []
  const outDir = opts.outDir ?? join(STANOS_DIR, "captures")
  if (opts.screenshots !== false) mkdirSync(outDir, { recursive: true })
  const stamp = `${Date.now()}`
  const shoot = async (i: number) => {
    if (opts.screenshots === false) return
    const p = join(outDir, `${opts.site ?? "page"}-${stamp}-${i}.png`)
    await page.screenshot({ path: p, fullPage: i === 0 && !opts.scroll })
    shots.push(p)
  }

  try {
    lastLoad = Date.now()
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: opts.timeoutMs ?? 30_000 })
    if (opts.waitFor) await page.waitForSelector(opts.waitFor, { timeout: opts.timeoutMs ?? 30_000 }).catch(() => undefined)
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined)
    await sleep(between(pace.min, pace.max))
    await shoot(0)
    for (let i = 1; i <= (opts.scroll ?? 0); i++) {
      await page.mouse.wheel(0, between(500, 800))
      await sleep(between(pace.min, pace.max))
      await shoot(i)
    }
    await Promise.all(pending)
  } finally {
    page.off("response", onResponse)
  }

  const result: Captured = { url, responses, screenshots: shots, ms: Date.now() - started }
  logTrajectory(opts, { at: new Date(started).toISOString(), site: opts.site ?? null, url, matched: responses.length, screenshots: shots.length, ms: result.ms })
  return result
}

/** Each capture appends one line: the data for measuring (and later learning) fast playbooks. */
export function logTrajectory(opts: Pick<CaptureOptions, "log">, row: Record<string, unknown>): void {
  const path = opts.log === undefined ? join(STANOS_DIR, "trajectories.jsonl") : opts.log
  if (!path) return
  try {
    mkdirSync(join(path, ".."), { recursive: true })
    appendFileSync(path, JSON.stringify(row) + "\n")
  } catch {
    // Logging never breaks a capture.
  }
}
