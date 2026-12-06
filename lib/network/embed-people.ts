import type postgres from "postgres"
import type { Embedder } from "@/lib/embed/embedder"
import { textHash } from "@/lib/embed/embedder"
import { personText } from "@/lib/embed/search"

// Handles that say something about a person in public. Messaging ids (whatsapp, telegram) can be
// phone numbers, so they never go into the text a vector is built from.
const PUBLIC_PLATFORMS = ["instagram", "x", "linkedin", "tiktok", "youtube", "threads", "bluesky", "github", "mastodon"]
const BATCH = 32
// The newest few of their own posts say what they're into now; more would drown out the bio.
const POSTS = 5
// Shortened links carry no meaning and differ on every post.
const withoutLinks = (text: string) => text.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim()
const MAX_PEOPLE = 100_000

export type EmbedPeopleSummary = {
  people: number
  /** Embedded on this run (or, in a dry run, that would be). */
  embedded: number
  /** Their text and model match the stored vector: skipped. */
  unchanged: number
  /** Left for a later run by `limit`. */
  deferred: number
}

type PersonText = { id: string; text: string; hash: string; stored: string | null }

/** Each person's search text (profile, affiliations, newest posts), as lib/embed/search.ts builds it, with the hash of the vector stored for `model`. */
export async function peopleToEmbed(sql: postgres.Sql | postgres.TransactionSql, model: string): Promise<PersonText[]> {
  const rows = await sql<{ id: string; name: string | null; bio: string | null; city: string | null; org: string | null; role: string | null; handles: { platform: string; handle: string }[]; orgs: string[]; posts: string[]; stored: string | null }[]>`
    select p.id, p.name, p.bio, p.city, p.org, p.role,
      coalesce((select jsonb_agg(jsonb_build_object('platform', h.platform, 'handle', h.handle) order by h.platform, h.handle)
                from handles h where h.person_id = p.id and h.platform in ${sql(PUBLIC_PLATFORMS)}), '[]') as handles,
      coalesce((select array_agg(distinct a.name order by a.name)
                from affiliations a where a.person_id = p.id and a.user_id is null), '{}') as orgs,
      coalesce((select array_agg(t.text order by t.published_at desc)
                from (select text, published_at from posts where person_id = p.id order by published_at desc limit ${POSTS}) t), '{}') as posts,
      e.text_hash as stored
    from people p
    left join person_embeddings e on e.person_id = p.id and e.model = ${model}
    order by p.id
    limit ${MAX_PEOPLE + 1}`
  if (rows.length > MAX_PEOPLE) throw new Error(`more than ${MAX_PEOPLE} people: embed them in pages`)
  return rows.map((r) => {
    // An affiliate badge ("Magic Hour") is where they work when the profile names no company.
    const text = personText({ id: r.id, name: r.name, bio: r.bio, city: r.city, role: r.role, org: r.org ?? (r.orgs.join(", ") || null), handles: r.handles, posts: r.posts.map(withoutLinks).filter(Boolean) })
    return { id: r.id, text, hash: textHash(`${model}\n${text}`), stored: r.stored }
  })
}

/**
 * Stores a vector for every person whose search text changed since the last run for this model,
 * in batches of 32, one upsert per batch. A failed batch saves nothing and stops the run; batches
 * before it stay saved, and a rerun picks up from there because their hashes now match.
 */
export async function embedPeople(
  sql: postgres.Sql,
  embedder: Embedder,
  o: { write: boolean; limit?: number },
): Promise<EmbedPeopleSummary> {
  if (o.limit !== undefined && (!Number.isInteger(o.limit) || o.limit < 1)) throw new Error("limit must be a whole number of at least 1")
  const all = await peopleToEmbed(sql, embedder.model)
  const changed = all.filter((p) => p.hash !== p.stored)
  const todo = changed.slice(0, o.limit ?? changed.length)
  const summary = { people: all.length, embedded: todo.length, unchanged: all.length - changed.length, deferred: changed.length - todo.length }
  if (!o.write) return summary

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH)
    const vectors = await embedder.embed(batch.map((p) => p.text))
    if (vectors.length !== batch.length || vectors.some((v) => v.length !== 384)) {
      throw new Error(`${embedder.model} returned ${vectors.length} vectors of ${vectors[0]?.length ?? 0} dimensions for ${batch.length} texts; person_embeddings holds 384`)
    }
    // Joined to people, so someone deleted since the read is skipped instead of failing the batch.
    await sql`
      insert into person_embeddings (person_id, model, embedding, text_hash)
      select u.id, ${embedder.model}, u.vec::extensions.vector, u.hash
      from unnest(${batch.map((p) => p.id)}::uuid[], ${vectors.map((v) => `[${Array.from(v).join(",")}]`)}::text[], ${batch.map((p) => p.hash)}::text[]) as u(id, vec, hash)
      join people p on p.id = u.id
      on conflict (person_id, model) do update
        set embedding = excluded.embedding, text_hash = excluded.text_hash, updated_at = now()`
  }
  return summary
}
