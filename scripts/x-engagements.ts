// Read every X account we have a handle for through X API v2, and save what it says about the
// people we know: each handle's X id and followers, bios where missing, affiliate badges, and
// replies, quotes, reposts and mentions between known people (lib/network/save-engagements.ts).
//
//   npm run x-engagements                       # dry run: reads X, saves nothing
//   npm run x-engagements -- --write [--posts=20] [--days=30] [--limit=200]
//
// Needs DATABASE_URL and X_BEARER_TOKEN. Only accounts with something not read in the last --days
// days are touched: a profile lookup (100 per call) when the profile is stale or the X id unknown,
// by X id when it is known (so a renamed account is still found), and the latest --posts posts when
// the posts are stale. Saves about every 100 accounts in its own transaction, never splitting one
// person's accounts, so a stop part way keeps what was saved. Prints counts only, never post text.

import { db } from "../lib/db/client.ts"
import { engagementsFromTimeline } from "../lib/ingest/x-posts.ts"
import { batchByPerson, saveXActivity, staleXHandles, type XActivity } from "../lib/network/save-engagements.ts"
import { XApiError, xPublic } from "../lib/x/public.ts"

const args = process.argv.slice(2)
const write = args.includes("--write")
const num = (name: string, fallback: number) => {
  const raw = args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) { console.error(`--${name} must be a whole number of at least 1`); process.exit(2) }
  return n
}
const posts = num("posts", 20)
const days = num("days", 30)
const limit = num("limit", 10_000)
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(2) }
if (!process.env.X_BEARER_TOKEN) { console.error("X_BEARER_TOKEN is not set"); process.exit(2) }

const BATCH = 100
const CONCURRENCY = 4

async function main() {
  const sql = db()
  const x = xPublic({ token: process.env.X_BEARER_TOKEN! })
  try {
    // Handles saved from old exports can be longer than X allows today; X would refuse the batch.
    const stale = (await staleXHandles(sql, { days, limit })).filter((h) => /^\w{1,15}$/.test(h.handle))
    const profilesStale = stale.filter((h) => h.profile || !h.x_id).length
    const postsWanted = new Set(stale.filter((h) => h.posts).map((h) => h.handle))
    console.log(`${stale.length} X accounts need a refresh: ${profilesStale} profiles, ${postsWanted.size} post reads${write ? "" : " (dry run)"}`)

    const totals = { looked_up: 0, missing: 0, protected: 0, unreadable: 0, accounts_read: 0, posts_read: 0, with_bio: 0, with_badge: 0, engagement_rows: 0 }
    const byKind: Record<string, number> = {}
    const saved = { profiles_matched: 0, ids_conflicting: 0, bios_added: 0, affiliations: 0, engagements_saved: 0, engagements_unknown_target: 0, unknown_authors: 0 }

    // One person's accounts stay in one batch: saving a batch replaces each person's engagement.
    for (const [n, batch] of batchByPerson(stale, BATCH).entries()) {
      // A known X id is looked up by id, so an account renamed since is still found; the rest by name.
      const byId = batch.filter((h) => h.profile && h.x_id).map((h) => h.x_id!)
      const byName = batch.filter((h) => !h.x_id).map((h) => h.handle)
      const [ids, names] = await Promise.all([
        byId.length ? x.lookupIds(byId) : { profiles: [], missing: [] },
        byName.length ? x.lookup(byName) : { profiles: [], missing: [] },
      ])
      const profiles = [...ids.profiles, ...names.profiles]
      totals.looked_up += profiles.length
      totals.missing += ids.missing.length + names.missing.length
      totals.with_bio += profiles.filter((p) => p.bio).length
      totals.with_badge += profiles.filter((p) => p.affiliation).length
      totals.protected += profiles.filter((p) => p.protected).length

      const activity: XActivity = { source: "x_api", profiles, engagements: [] }
      // Accounts whose X id is saved and whose profile is fresh skip the lookup.
      const known = batch.filter((h) => !h.profile && h.x_id).map((h) => ({ id: h.x_id!, handle: h.handle, protected: false }))
      const wanted = new Set(batch.filter((h) => postsWanted.has(h.handle)).flatMap((h) => [h.handle, h.x_id ?? ""]))
      const readable = [...profiles.filter((p) => !p.protected).map((p) => ({ id: p.id, handle: p.username, protected: false })), ...known]
        .filter((p) => wanted.has(p.handle) || wanted.has(p.id))
      await pool(readable, CONCURRENCY, async (p) => {
        try {
          const raw = await x.posts(p.id, posts)
          const read = raw.reduce<number>((n, page) => n + (Array.isArray((page as { data?: unknown }).data) ? (page as { data: unknown[] }).data.length : 0), 0)
          totals.accounts_read++
          totals.posts_read += read
          const rows = engagementsFromTimeline(p.id, raw)
          for (const r of rows) byKind[r.kind] = (byKind[r.kind] ?? 0) + r.count
          totals.engagement_rows += rows.length
          activity.engagements.push({ from_user_id: p.id, posts: read, rows })
        } catch (e) {
          // An account X won't show (suspended, or private since the lookup) is skipped. Anything
          // about our own access (credits, token, rate limit) stops the run.
          if (e instanceof XApiError && [403, 404].includes(e.status)) { totals.unreadable++; return }
          throw e
        }
      })
      if (write) {
        const s = await saveXActivity(sql, activity)
        for (const k of Object.keys(saved) as (keyof typeof saved)[]) saved[k] += s[k]
      }
      console.log(`  batch ${n + 1}: ${activity.profiles.length} profiles, ${activity.engagements.length} accounts' posts`)
    }

    console.log("\nRead from X:", totals)
    console.log("Engagement in the posts read, by kind (posts):", byKind)
    if (write) console.log("Saved:", saved)
  } finally {
    await sql.end()
  }
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await work(items[next++])
  }))
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
