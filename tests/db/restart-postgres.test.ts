// A restart with DATABASE_URL set: one server process makes changes and gets SIGTERM, as on a
// Railway redeploy; the next loads from Postgres and reads them back. No files are written.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, test } from "node:test"
import { db } from "@/lib/db/client"

const sql = db()
const dir = mkdtempSync(join(tmpdir(), "stanos-restart-"))
const AVERY = "20000000-0000-4000-8000-000000000001"
const person = randomUUID()
const contact = randomUUID()
const ns = "t-restart"
const note = `restart note ${person.slice(0, 8)}`
after(async () => {
  await sql`delete from cache_entries where namespace = ${ns}`
  await sql`delete from feedback where comment = ${note}`
  await sql`delete from connections where person_id in ${sql([person, contact])}`
  await sql`delete from handles where person_id in ${sql([person, contact])}`
  await sql`delete from people where id in ${sql([person, contact])}`
  rmSync(dir, { recursive: true, force: true })
  await sql.end()
})

const lib = process.cwd()
/** Runs `body` in a server-like process (persistence on, Postgres on); returns its exit status and last line. */
function server(body: string) {
  const r = spawnSync("npx", ["tsx", "-e", `(async () => { ${body} })().catch((e) => { console.error(e); process.exit(1) })`], {
    env: { ...process.env, NODE_TEST_CONTEXT: "", npm_lifecycle_event: "", STANOS_PERSIST: "1", STANOS_STORE: "postgres", STANOS_DATA_DIR: dir },
    encoding: "utf8",
    timeout: 60_000,
  })
  return { status: r.status, last: r.stdout.trim().split("\n").at(-1) ?? "", stderr: r.stderr }
}
const modules = `
  const c = require("${lib}/lib/cache.ts"); const n = require("${lib}/lib/tools/network-data.ts"); const f = require("${lib}/lib/feedback.ts")
`

describe("restart on Postgres", () => {
  test("changes made before SIGTERM are saved, and the next process loads them", () => {
    const first = server(`${modules}
      c.cacheSet("${ns}", "card", { name: "Maya" }, 3_600_000)
      c.cacheSet("${ns}", "cleared", 1, 3_600_000)
      c.cacheSet("${ns}", "cleared", null, 1)
      n.addPerson({ id: "${person}", name: "Restart Person" }, [{ platform: "instagram", handle: "restart_${person.slice(0, 8)}", person_id: "${person}", url: null }])
      n.addConnection({ user_id: "${AVERY}", person_id: "${person}", source: "manual", i_follow: true })
      f.logFeedback({ at: new Date().toISOString(), user_id: "${AVERY}", rating: "good", reaction: "like", reply: "r", asked: "a", comment: "${note}" })
      process.kill(process.pid, "SIGTERM")
      await new Promise((r) => setTimeout(r, 30_000))
    `)
    assert.equal(first.status, 143, first.stderr)

    const second = server(`${modules}
      await c.loadCacheFromDatabase()
      await n.loadNetworkFromDatabase()
      console.log(JSON.stringify({
        card: c.cacheGet("${ns}", "card") ?? null,
        cleared: c.cacheGet("${ns}", "cleared") ?? null,
        person: n.personById("${person}")?.name ?? null,
        follows: n.connectionOf("${AVERY}", "${person}")?.i_follow ?? null,
        feedback: (await f.readFeedback(500)).some((e) => e.comment === "${note}"),
      }))
      await require("${lib}/lib/db/client.ts").db().end()
    `)
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.last), { card: { name: "Maya" }, cleared: null, person: "Restart Person", follows: true, feedback: true })
    assert.deepEqual(readdirSync(dir), [], "nothing is written to the data directory")
  })

  test("a second disconnect after a reconnect is saved, and so is a tie written again once the user's email for the person is known", async () => {
    const run = server(`${modules}
      await n.loadNetworkFromDatabase()
      const tie = { user_id: "${AVERY}", person_id: "${contact}", source: "gmail", email_count: 1 }
      n.addPerson({ id: "${contact}", name: "Contact" }, [])
      n.addConnection({ ...tie, source: "manual" })
      n.addConnection(tie)
      n.forgetSources("${AVERY}", ["gmail"])
      n.addConnection(tie)
      n.forgetSources("${AVERY}", ["gmail"])
      n.addConnection({ ...tie, source: "manual", dm_count: 2 })
      n.addPerson({ id: "${contact}", name: "Contact" }, [{ platform: "email", handle: "contact-${contact.slice(0, 8)}@example.com", person_id: "${contact}", url: null }], "${AVERY}")
      n.addConnection({ ...tie, source: "manual", dm_count: 2 })
      process.kill(process.pid, "SIGTERM")
      await new Promise((r) => setTimeout(r, 30_000))
    `)
    assert.equal(run.status, 143, run.stderr)
    const [tie] = await sql<{ sources: string[]; emails: string[] }[]>`
      select sources, emails from connections where user_id = ${AVERY} and person_id = ${contact}`
    assert.deepEqual(tie, { sources: ["manual"], emails: [`contact-${contact.slice(0, 8)}@example.com`] })
  })
})
