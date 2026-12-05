// capture() against a local page only: a node:http server whose page fetch()es a JSON
// endpoint, like a guest list loading. Never against real sites. Skips without Chrome.

import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { capture, openBrowser } from "./capture.ts"
import { extractInstagram, extractLinkedIn, extractLuma, playbookFor, runPlaybook } from "./playbooks.ts"

const CHROME = process.platform === "darwin"
  ? existsSync("/Applications/Google Chrome.app")
  : existsSync("/usr/bin/google-chrome") || existsSync("/opt/google/chrome/chrome")

const GUESTS = { entries: [{ guest: { api_id: "usr-a", name: "Gus Guest", instagram_handle: "gus.draws" } }, { guest: { api_id: "usr-b", name: "Ivy Invitee" } }] }

function serve() {
  const server = createServer((req, res) => {
    if (req.url === "/api/guests") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify(GUESTS))
    } else if (req.url === "/api/other") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end("{}")
    } else {
      res.writeHead(200, { "content-type": "text/html" })
      res.end(`<html><body style="height:3000px"><h1>Guests</h1><ul id="list"></ul><script>
        fetch('/api/other');
        fetch('/api/guests').then(r => r.json()).then(d => {
          for (const e of d.entries) { const li = document.createElement('li'); li.textContent = e.guest.name; document.getElementById('list').appendChild(li) }
        })</script></body></html>`)
    }
  })
  return new Promise<{ url: string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/event`, close: () => server.close() })),
  )
}

test("capture keeps the page's own matching JSON responses and screenshots each scroll", { skip: !CHROME && "Chrome not installed", timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "stanos-capture-"))
  const { url, close } = await serve()
  const ctx = await openBrowser({ profileDir: join(dir, "profile"), headless: true })
  try {
    const log = join(dir, "traj.jsonl")
    const got = await capture(ctx, url, { match: [/\/api\/guests/], waitFor: "li", scroll: 1, outDir: dir, pace: { min: 10, max: 20 }, minGapMs: 0, log, site: "test" })
    assert.equal(got.responses.length, 1) // /api/other is not kept
    assert.deepEqual(got.responses[0].json, GUESTS)
    assert.equal(got.screenshots.length, 2)
    assert.ok(got.screenshots.every((p) => existsSync(p)))
    const row = JSON.parse(readFileSync(log, "utf8").trim())
    assert.equal(row.site, "test")
    assert.equal(row.matched, 1)

    // A playbook reads the same responses; with no match it falls back to OCR (stubbed here).
    const pb = { site: "test_guests", platform: "luma" as const, urlPattern: /./, responseMatch: [/\/api\/guests/], scroll: 0, extract: extractLuma }
    const net = await runPlaybook(ctx, url, { playbook: pb, outDir: dir, pace: { min: 10, max: 20 }, minGapMs: 0, log })
    assert.equal(net.via, "network")
    assert.deepEqual(net.contacts.map((c) => c.name), ["Gus Guest", "Ivy Invitee"])
    assert.deepEqual(net.contacts[0].handles, [{ platform: "instagram", handle: "gus.draws" }])

    const ocr = async () => [{ text: "Olive Ocr", x: 0, y: 0.1, w: 0.2, h: 0.02 }]
    const shot = await runPlaybook(ctx, url, { playbook: { ...pb, responseMatch: [/nothing-matches/] }, outDir: dir, pace: { min: 10, max: 20 }, minGapMs: 0, log, ocr })
    assert.equal(shot.via, "screenshot")
    assert.deepEqual(shot.contacts.map((c) => c.name), ["Olive Ocr"])
  } finally {
    await ctx.close()
    close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("extractors find user-shaped objects anywhere in a response", () => {
  assert.deepEqual(
    extractInstagram({ data: { users: [{ username: "gus.draws", full_name: "Gus Guest", pk: "1" }, { username: "ivy", full_name: "" }, { username: "gus.draws", full_name: "Gus Guest" }] } })
      .map((c) => [c.name, c.handles[0].handle, c.source]),
    [["Gus Guest", "gus.draws", "browser"], [null, "ivy", "browser"]],
  )
  assert.deepEqual(
    extractLinkedIn({ included: [{ publicIdentifier: "mona-m", firstName: "Mona", lastName: "Mutual", headline: "PM at Test" }, { entityUrn: "x" }] })
      .map((c) => [c.name, c.handles[0].handle, c.role]),
    [["Mona Mutual", "mona-m", "PM at Test"]],
  )
  assert.deepEqual(extractLuma({ a: [{ api_id: "evt-1", name: "not a user" }, { api_id: "usr-1", first_name: "Gus", last_name: "Guest" }] }).map((c) => c.name), ["Gus Guest"])
})

test("playbooks match the pages they read", () => {
  assert.equal(playbookFor("https://luma.com/abc12345")?.site, "luma_guests")
  assert.equal(playbookFor("https://www.instagram.com/some.creator/following/")?.site, "instagram_following")
  assert.equal(playbookFor("https://www.instagram.com/some.creator/")?.site, "instagram_followed_by")
  assert.equal(playbookFor("https://www.linkedin.com/search/results/people/?connectionOf=%5B%22abc%22%5D&network=%5B%22F%22%5D")?.site, "linkedin_mutuals")
  assert.equal(playbookFor("https://example.com"), null)
})
