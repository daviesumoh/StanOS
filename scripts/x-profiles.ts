// Fill X ids, bios, follower counts and affiliate labels for people we already have, cheaply.
//
//   npm run x-profiles                                  # dry run: counts the X ids it would save
//   npm run x-profiles -- --write                       # saves X ids from cached following lists (free)
//   npm run x-profiles -- --write --socialcrawl=<handle> [--max-credits=3] [--as-following-of=<person id>]
//
// X ids come from the Apify following lists in cache_entries, which already hold each account's id.
// --socialcrawl reads who <handle> follows from SocialCrawl (about 67 profiles a credit) and saves
// their profiles with source socialcrawl; it runs only with --write, since a dry run would pay for
// nothing. --as-following-of also saves the list as that person's X follows (saveFollowingList),
// adding anyone not yet in the database; for a user that becomes their connections too. Without it
// only accounts already in the database are filled. Needs DATABASE_URL, and SOCIALCRAWL_API_KEY for
// --socialcrawl. Prints counts only.

import { db } from "../lib/db/client.ts"
import { socialcrawlXFollowing } from "../lib/ingest/socialcrawl.ts"
import { saveXActivity, saveXIds } from "../lib/network/save-engagements.ts"
import { saveFollowingList } from "../lib/network/save-import.ts"

const args = process.argv.slice(2)
const write = args.includes("--write")
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const owner = opt("socialcrawl")
const maxCredits = Number(opt("max-credits") ?? 3)
const followingOf = opt("as-following-of")
function refuse(message: string): never {
  console.error(message)
  process.exit(2)
}
if (!process.env.DATABASE_URL) refuse("DATABASE_URL is not set")
if (owner !== undefined && !write) refuse("--socialcrawl spends credits, so it runs only with --write")
if (owner !== undefined && !process.env.SOCIALCRAWL_API_KEY) refuse("SOCIALCRAWL_API_KEY is not set")
if (followingOf !== undefined && owner === undefined) refuse("--as-following-of needs --socialcrawl=<that person's X handle>")
if (!Number.isInteger(maxCredits) || maxCredits < 1 || maxCredits > 50) refuse("--max-credits must be a whole number from 1 to 50")

async function main() {
  const sql = db()
  try {
    // Every cached X following list, whatever its owner: the rows carry each account's X id.
    const rows = await sql<{ handle: string; x_id: string }[]>`
      select distinct lower(a->>'handle') as handle, a->>'platform_user_id' as x_id
      from cache_entries c, jsonb_array_elements(c.value->'following') a
      where c.namespace = 'apify:following' and c.key like 'x:%' and c.value->>'platform' = 'x'
        and coalesce(a->>'platform_user_id', '') ~ '^[0-9]+$' and lower(a->>'handle') ~ '^[a-z0-9_]{1,15}$'`
    console.log(`${rows.length} X ids in cached following lists`)
    if (write) console.log("X ids:", await saveXIds(sql, [...rows]))

    if (owner !== undefined) {
      const list = await socialcrawlXFollowing(owner, { apiKey: process.env.SOCIALCRAWL_API_KEY!, maxCredits })
      const s = list.profiles
      console.log(`SocialCrawl: ${s.length} profiles for ${list.credits} credits (${list.complete ? "whole list" : "stopped at the credit cap"});`,
        `${s.filter((p) => p.bio).length} with a bio, ${s.filter((p) => p.affiliation).length} with an affiliate label`)
      if (followingOf !== undefined) {
        // Saved first, so the profiles below find every account as a handle.
        const saved = await saveFollowingList(sql, {
          owner_id: followingOf, platform: "x", complete: list.complete,
          accounts: s.map((p) => ({ handle: p.username, name: p.name })),
        })
        console.log("Following saved:", saved)
      }
      const totals: Record<string, number> = {}
      for (let i = 0; i < s.length; i += 1000) {
        const saved = await saveXActivity(sql, { source: "socialcrawl", profiles: s.slice(i, i + 1000), engagements: [] })
        for (const [k, v] of Object.entries(saved)) totals[k] = (totals[k] ?? 0) + v
      }
      console.log("Saved:", totals)
    }
  } finally {
    await sql.end()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
