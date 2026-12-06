// Read the newest posts of every X account whose posts are stale, from SocialCrawl, and save each
// person's own posts (lib/network/save-posts.ts) so search can embed what they talk about.
//
//   npm run x-posts                                  # dry run: counts and the credit estimate, no calls
//   npm run x-posts -- --write --max-credits=200 [--days=30] [--limit=500]
//
// Needs DATABASE_URL and SOCIALCRAWL_API_KEY. One page per account: 1 credit, 10 to 20 posts.
// Stops at --max-credits, or at the first refusal other than a missing account (out of credits,
// bad key), since every later call would fail the same way. Saves every 50 accounts in its own
// transaction, so a stop part way keeps what was read. Prints counts only, never post text.
// Then run npm run embed-people to embed the new posts.

import { db } from "../lib/db/client.ts"
import { SocialCrawlError, socialcrawlXPosts } from "../lib/ingest/socialcrawl.ts"
import { staleXHandles } from "../lib/network/save-engagements.ts"
import { saveXPosts, type XPostsRead } from "../lib/network/save-posts.ts"

const args = process.argv.slice(2)
const write = args.includes("--write")
const num = (name: string, fallback: number | undefined) => {
  const raw = args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) { console.error(`--${name} must be a whole number of at least 1`); process.exit(2) }
  return n
}
const days = num("days", 30)!
const limit = num("limit", 10_000)!
const maxCredits = num("max-credits", undefined)
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(2) }
if (write && !process.env.SOCIALCRAWL_API_KEY) { console.error("SOCIALCRAWL_API_KEY is not set"); process.exit(2) }
if (write && maxCredits === undefined) { console.error("--write needs --max-credits: each account costs a credit"); process.exit(2) }

const SAVE_EVERY = 50
const CONCURRENCY = 4

async function main() {
  const sql = db()
  try {
    // Handles saved from old exports can be longer than X allows today; SocialCrawl would refuse them.
    const stale = (await staleXHandles(sql, { days, limit })).filter((h) => h.posts && /^\w{1,15}$/.test(h.handle))
    if (!write) {
      console.log(`${stale.length} X accounts have posts older than ${days} days or never read: about ${stale.length} credits (dry run)`)
      return
    }
    const todo = stale.slice(0, maxCredits)
    const totals = { accounts: 0, posts: 0, missing: 0, people: 0, unknown: 0, credits: 0 }
    let pending: XPostsRead[] = []
    let stop: Error | null = null
    const flush = async () => {
      if (!pending.length) return
      const batch = pending
      pending = []
      const s = await sql.begin((tx) => saveXPosts(tx, "socialcrawl", batch))
      totals.people += s.people
      totals.unknown += s.unknown
    }

    let next = 0
    const worker = async () => {
      while (!stop && next < todo.length && totals.credits < maxCredits!) {
        const h = todo[next++]
        try {
          const r = await socialcrawlXPosts(h.handle, { apiKey: process.env.SOCIALCRAWL_API_KEY! })
          totals.credits += r.credits
          totals.accounts++
          totals.posts += r.posts.length
          pending.push({ handle: h.handle, authorId: r.authorId, posts: r.posts })
          if (pending.length >= SAVE_EVERY) await flush()
        } catch (e) {
          if (e instanceof SocialCrawlError && e.status === 404) { totals.missing++; continue }
          stop ??= e as Error
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    await flush()
    console.log(`read ${totals.accounts} accounts (${totals.missing} not found), ${totals.posts} posts, ${totals.credits} credits; saved on ${totals.people} people, ${totals.unknown} accounts matched nobody`)
    if (stop) throw stop
    console.log("next: npm run embed-people -- --write --model=<model> to embed the new posts")
  } finally {
    await sql.end()
  }
}

main().catch((e: unknown) => {
  console.error(`x-posts stopped: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
