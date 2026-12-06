// Copy the live server's file-based network, cache and feedback into Postgres (DATABASE_URL).
//
//   STANOS_DEMO_TEAM=... npm run migrate-disk -- ./railway-data            # dry run: saves nothing
//   STANOS_DEMO_TEAM=... npm run migrate-disk -- ./railway-data --write --id-map=./id-map.json
//
// The folder is a copy of the server's STANOS_DATA_DIR. STANOS_DEMO_TEAM must match the server's,
// because the server builds the team network from it before replaying network-overlay.json.
// Everything is saved in one transaction: a failure saves nothing. Only counts are printed.
// With --write, --id-map writes the ids saved under other ids ({ people, users }: old -> new)
// once the transaction commits, for copying the conversations in store.json, which are not
// copied here (#66). Web accounts (accounts.json) are not copied either.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const args = process.argv.slice(2)
const write = args.includes("--write")
const idMapFile = args.find((a) => a.startsWith("--id-map="))?.slice("--id-map=".length)
const dir = args.find((a) => !a.startsWith("--"))

function refuse(message: string): never {
  console.error(message)
  process.exit(2)
}

if (!dir) refuse("usage: npm run migrate-disk -- <copy of STANOS_DATA_DIR> [--write] [--id-map=<file>]")
if (idMapFile === "") refuse("--id-map needs a file: --id-map=./id-map.json")
if (!existsSync(path.join(dir, "network-overlay.json"))) refuse(`${dir}/network-overlay.json not found`)
// Without it the loader falls back to the fixture network, which is fake data.
if (!process.env.STANOS_DEMO_TEAM) refuse("STANOS_DEMO_TEAM is not set: copy it from the server's variables")
if (process.env.STANOS_NETWORK) refuse("STANOS_NETWORK is set: the server doesn't use it, so unset it here")
if (!process.env.DATABASE_URL) refuse("DATABASE_URL is not set")

// The loader reads these when it is first imported. STANOS_STORE=memory makes it read the files
// even though DATABASE_URL is set.
process.env.STANOS_DATA_DIR = path.resolve(dir)
process.env.STANOS_STORE = "memory"
delete process.env.STANOS_PERSIST

async function main() {
  const { network } = await import("../lib/tools/network-data.ts")
  const { planDiskMigration, privateOwnersFromOverlay, saveDiskMigration, withStoreUsers } = await import("../lib/network/disk-import.ts")
  const { db } = await import("../lib/db/client.ts")
  const { applyCacheOps, cacheCopy } = await import("../lib/cache-store.ts")
  const { readFeedback } = await import("../lib/feedback.ts")
  const { applyFeedbackOps, feedbackCopy } = await import("../lib/feedback-store.ts")
  const cacheFile = path.join(dir!, "cache.json")
  const savedCache: unknown = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {}
  const feedback = await readFeedback(Number.MAX_SAFE_INTEGER)

  const storeFile = path.join(dir!, "store.json")
  const store = existsSync(storeFile) ? JSON.parse(readFileSync(storeFile, "utf8")) as { users?: unknown } : {}
  const net = withStoreUsers(network, store)
  const overlayFile = path.join(dir!, "network-overlay.json")
  const owners = privateOwnersFromOverlay(existsSync(overlayFile) ? JSON.parse(readFileSync(overlayFile, "utf8")) : [])
  const plan = planDiskMigration(net, owners)
  console.log(`On disk: ${net.users.length} users (${net.users.length - network.users.length} only in store.json), ${network.people.length} people, ${network.handles.length} handles, ` +
    `${network.connections.length} connections, ${network.follows.length} follows`)
  console.log(`Planned: ${plan.imports.length} user imports, ${plan.followingLists.length} partial following lists`)
  for (const [reason, n] of Object.entries(plan.skipped)) if (n) console.log(`  not copied: ${n} ${reason.replaceAll("_", " ")}`)

  const sql = db()
  const dryRun = new Error("dry run")
  let idMap: { people: Record<string, string>; users: Record<string, string> } | null = null
  try {
    await sql.begin(async (tx) => {
      const s = await saveDiskMigration(tx, plan)
      const sum = (k: "people_created" | "people_matched" | "connections" | "follows" | "handles_added") => s.imports.reduce((t, i) => t + i[k], 0)
      console.log(`${write ? "Saved" : "Would save"}: ${s.users} users (${s.imports.filter((i) => i.user_created).length} new), ` +
        `${sum("people_created") + s.people_created_by_lists} new people, ${sum("people_matched")} already known, ` +
        `${sum("connections")} connections, ${sum("follows") + s.follows} follows, ${sum("handles_added")} new handles`)
      if (s.lists_without_owner) console.log(`  not copied: ${s.lists_without_owner} following lists whose owner isn't in the database`)
      const unmerged = s.imports.reduce((t, i) => t + i.people_unmerged, 0)
      if (unmerged) console.log(`  ${unmerged} people matched two existing people; each was saved under the first`)

      const { people, users } = s.id_map
      idMap = s.id_map
      console.log(`Id map: ${Object.keys(people).length} people and ${Object.keys(users).length} users saved under other ids`)

      const cache = cacheCopy(savedCache, { ...people, ...users }, Date.now())
      const cacheSaved = await applyCacheOps(tx, cache.ops)
      console.log(`Cache: ${cacheSaved.applied} entries ${write ? "copied" : "to copy"} (${cache.rewritten} with ids rewritten); ` +
        `left out ${cache.skipped.expired} expired, ${cache.skipped.cleared} cleared, ${cache.skipped.malformed} malformed`)
      const fed = await applyFeedbackOps(tx, feedbackCopy(feedback, users))
      console.log(`Feedback: ${fed.applied} entries ${write ? "copied" : "to copy"}`)
      const refusals: Array<[string, Array<{ code: string }>]> = [["cache entries", cacheSaved.refused], ["feedback entries", fed.refused]]
      for (const [label, refused] of refusals) {
        const byCode = Map.groupBy(refused, (r) => r.code)
        for (const [code, rows] of byCode) console.log(`  not copied: ${rows.length} ${label} the database refused (${code})`)
      }
      if (!write) throw dryRun
    })
  } catch (e) {
    if (e !== dryRun) throw e
    console.log("Dry run: nothing was saved. Run again with --write to save.")
  } finally {
    await sql.end()
  }
  // Only after the commit: a dry run's or a failed run's new ids were rolled back.
  if (write && idMap && idMapFile) {
    writeFileSync(idMapFile, JSON.stringify(idMap, null, 2) + "\n", { mode: 0o600 })
    console.log(`Id map written to ${idMapFile}`)
  } else if (write && idMap) console.log("Id map not written: pass --id-map=<file> to keep it")

  const accountsFile = path.join(dir!, "accounts.json")
  if (existsSync(accountsFile)) {
    const { accounts } = JSON.parse(readFileSync(accountsFile, "utf8")) as { accounts?: unknown[] }
    console.log(`Not copied: ${accounts?.length ?? 0} web accounts (accounts.json)`)
  }
  const messages = (store as { messages?: unknown[] }).messages
  if (messages) console.log(`Not copied: conversations in store.json (${messages.length} messages), until the Postgres store (#66)`)
}

main().catch((e) => {
  console.error("Failed, nothing saved:", e instanceof Error ? e.message : String(e))
  process.exit(1)
})
