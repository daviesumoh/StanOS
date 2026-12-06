// Copy the live server's file-based network into Postgres (DATABASE_URL).
//
//   STANOS_DEMO_TEAM=... npm run migrate-disk -- ./railway-data            # dry run: saves nothing
//   STANOS_DEMO_TEAM=... npm run migrate-disk -- ./railway-data --write
//
// The folder is a copy of the server's STANOS_DATA_DIR. STANOS_DEMO_TEAM must match the server's,
// because the server builds the team network from it before replaying network-overlay.json.
// Everything is saved in one transaction: a failure saves nothing. Only counts are printed.
// Web accounts (accounts.json) and conversations (store.json) are not copied here.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const args = process.argv.slice(2)
const write = args.includes("--write")
const dir = args.find((a) => !a.startsWith("--"))

function refuse(message: string): never {
  console.error(message)
  process.exit(2)
}

if (!dir) refuse("usage: npm run migrate-disk -- <copy of STANOS_DATA_DIR> [--write]")
if (!existsSync(path.join(dir, "network-overlay.json"))) refuse(`${dir}/network-overlay.json not found`)
// Without it the loader falls back to the fixture network, which is fake data.
if (!process.env.STANOS_DEMO_TEAM) refuse("STANOS_DEMO_TEAM is not set: copy it from the server's variables")
if (process.env.STANOS_NETWORK) refuse("STANOS_NETWORK is set: the server doesn't use it, so unset it here")
if (!process.env.DATABASE_URL) refuse("DATABASE_URL is not set")

// The loader reads these when it is first imported.
process.env.STANOS_DATA_DIR = path.resolve(dir)
delete process.env.STANOS_PERSIST

async function main() {
  const { network } = await import("../lib/tools/network-data.ts")
  const { planDiskMigration, saveDiskMigration } = await import("../lib/network/disk-import.ts")
  const { db } = await import("../lib/db/client.ts")

  const plan = planDiskMigration(network)
  console.log(`On disk: ${network.users.length} users, ${network.people.length} people, ${network.handles.length} handles, ` +
    `${network.connections.length} connections, ${network.follows.length} follows`)
  console.log(`Planned: ${plan.imports.length} user imports, ${plan.followingLists.length} partial following lists`)
  for (const [reason, n] of Object.entries(plan.skipped)) if (n) console.log(`  not copied: ${n} ${reason.replaceAll("_", " ")}`)

  const sql = db()
  const dryRun = new Error("dry run")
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
      if (!write) throw dryRun
    })
  } catch (e) {
    if (e !== dryRun) throw e
    console.log("Dry run: nothing was saved. Run again with --write to save.")
  } finally {
    await sql.end()
  }

  for (const [file, what] of [["accounts.json", "web accounts"], ["store.json", "conversations"]] as const) {
    const p = path.join(dir!, file)
    if (!existsSync(p)) continue
    const data = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>
    const n = Array.isArray(data.accounts) ? data.accounts.length : Object.keys(data).length
    console.log(`Not copied: ${file} (${what}, ${n} ${Array.isArray(data.accounts) ? "accounts" : "top-level keys"})`)
  }
}

main().catch((e) => {
  console.error("Failed, nothing saved:", e instanceof Error ? e.message : String(e))
  process.exit(1)
})
