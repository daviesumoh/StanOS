import type postgres from "postgres"
import type { XPost } from "@/lib/ingest/socialcrawl"
import type { XSource } from "@/lib/network/save-engagements"

/** One account's posts page, as read: the handle asked for and the X id the posts carried. */
export type XPostsRead = { handle: string; authorId: string | null; posts: XPost[] }

const MAX_READS = 1000

/**
 * Saves each account's own posts on the person who holds that X handle, replacing what the same
 * source saved for them before, and records the read in post_scrapes (even with no posts, so the
 * account isn't paid for again until it is stale). An account matches by X id; by username only
 * while the handle has no X id, since X gives freed usernames to new accounts. An account with no
 * posts carries no id, so it matches by username. Run it in a transaction.
 */
export async function saveXPosts(sql: postgres.Sql | postgres.TransactionSql, source: XSource, reads: XPostsRead[]): Promise<{ people: number; posts: number; unknown: number }> {
  if (reads.length > MAX_READS) throw new Error(`invalid posts: more than ${MAX_READS} accounts`)
  reads.forEach((r, i) => {
    if (!/^\w{1,15}$/.test(r.handle)) throw new Error(`invalid posts: reads[${i}].handle is not an X username`)
    if (r.authorId !== null && !/^\d{1,25}$/.test(r.authorId)) throw new Error(`invalid posts: reads[${i}].authorId is not an X id`)
  })
  if (!reads.length) return { people: 0, posts: 0, unknown: 0 }

  const matched = await sql<{ handle: string; person_id: string }[]>`
    select r.handle, h.person_id
    from unnest(${reads.map((r) => r.handle.toLowerCase())}::text[], ${reads.map((r) => r.authorId)}::text[]) as r(handle, author_id)
    join handles h on h.platform = 'x'
      and (h.platform_user_id = r.author_id
           or (h.handle = r.handle and (h.platform_user_id is null or r.author_id is null)))`
  const personOf = new Map(matched.map((m) => [m.handle, m.person_id]))
  const known = reads.filter((r) => personOf.has(r.handle.toLowerCase()))
  const rows = known.flatMap((r) => r.posts.map((p) => ({ ...p, person_id: personOf.get(r.handle.toLowerCase())! })))
  const people = [...new Set(known.map((r) => personOf.get(r.handle.toLowerCase())!))]

  // Posts the latest read no longer shows (older ones that fell off the page) are dropped.
  await sql`
    delete from posts p
    where p.platform = 'x' and p.source = ${source} and p.person_id = any(${people}::uuid[])
      and not (p.post_id = any(${rows.map((r) => r.id)}::text[]))`
  if (rows.length) {
    await sql`
      insert into posts (platform, post_id, person_id, kind, text, published_at, source)
      select 'x', u.id, u.person_id, u.kind, u.text, u.published_at, ${source}
      from unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => r.person_id)}::uuid[], ${rows.map((r) => r.kind)}::text[],
                  ${rows.map((r) => r.text)}::text[], ${rows.map((r) => r.published_at)}::timestamptz[]) as u(id, person_id, kind, text, published_at)
      on conflict (platform, post_id) do update
        set kind = excluded.kind, text = excluded.text, published_at = excluded.published_at, source = excluded.source, fetched_at = now()
        where posts.person_id = excluded.person_id`
  }
  const perPerson = new Map<string, number>()
  for (const r of rows) perPerson.set(r.person_id, (perPerson.get(r.person_id) ?? 0) + 1)
  const counts = people.map((id) => perPerson.get(id) ?? 0)
  await sql`
    insert into post_scrapes (person_id, platform, scraped_at, posts, source)
    select u.person_id, 'x', now(), u.posts, ${source}
    from unnest(${people}::uuid[], ${counts}::int[]) as u(person_id, posts)
    on conflict (person_id, platform) do update set scraped_at = now(), posts = excluded.posts, source = excluded.source`
  return { people: people.length, posts: rows.length, unknown: reads.length - known.length }
}
