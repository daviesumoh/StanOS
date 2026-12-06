// Start watching the X posts of users who signed up before post watching existed
// (lib/onboarding/post-watch.ts). New sign-ups get a watch from the sign-up scrape.
//
//   npm run watch-posts                      # dry run: which users would be watched
//   npm run watch-posts -- --write [--user=<users.id>]
//
// Needs DATABASE_URL and SOCIALCRAWL_API_KEY. A user is watched when their own person has an X
// handle. Each watch's first run, in the live app's job loop, reads their last 3 posts (1 credit)
// and then runs daily. A user already watched isn't watched twice. Prints counts and user ids only.
//
// Only once the live app runs a build with post watching: an older job loop takes the job for a
// sign-up scrape and texts the user a sign-up message.

import { db } from "../lib/db/client.ts"
import { queuePostWatch } from "../lib/onboarding/post-watch.ts"
import { getStore } from "../lib/db/memory.ts"

const args = process.argv.slice(2)
const write = args.includes("--write")
const only = args.find((a) => a.startsWith("--user="))?.slice(7)
if (only !== undefined && !/^[0-9a-f-]{36}$/.test(only)) { console.error("--user must be a users.id"); process.exit(2) }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(2) }
if (!process.env.SOCIALCRAWL_API_KEY) { console.error("SOCIALCRAWL_API_KEY is not set: nothing could be read"); process.exit(2) }
process.env.STANOS_STORE = "postgres"

async function main() {
  const sql = db()
  try {
    const users = await sql<{ id: string; handle: string; watched: boolean }[]>`
      select u.id, h.handle,
        exists (select 1 from jobs j where j.user_id = u.id and j.done_at is null and j.payload ? 'xPosts') as watched
      from users u join handles h on h.person_id = u.person_id and h.platform = 'x'
      where ${only ?? null}::uuid is null or u.id = ${only ?? null}::uuid
      order by u.created_at`
    const todo = users.filter((u) => !u.watched)
    console.log(`${users.length} users with an X handle, ${users.length - todo.length} already watched, ${todo.length} to start${write ? "" : " (dry run)"}`)
    if (!write) return
    const store = getStore()
    for (const u of todo) await queuePostWatch(store, u.id, u.handle, new Date())
    console.log(`started ${todo.length}: ${todo.map((u) => u.id.slice(0, 8)).join(", ")}`)
  } finally {
    await sql.end()
  }
}

main().catch((e: unknown) => {
  console.error(`watch-posts stopped: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
