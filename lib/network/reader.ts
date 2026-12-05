import type postgres from "postgres"
import { withTimeout } from "@/lib/db/client"
import type { NetworkReader, PathRow } from "@/lib/ranking/find-paths.ts"

/** NetworkReader over the Postgres tables; queries match docs/2-data-model.md. */
export function postgresNetworkReader(sql: postgres.Sql | postgres.TransactionSql): NetworkReader {
  return {
    async personOf(user) {
      const [row] = await withTimeout(sql, (tx) => tx<{ person_id: string }[]>`
        select person_id from users where id = ${user}`)
      return row?.person_id ?? null
    },

    // The job that scrapes following lists isn't built yet; until it is,
    // find_paths ranks with the follows already stored.
    async ensureFollowing() {},

    async pathsTo(user, target) {
      const rows = await withTimeout(sql, (tx) => tx<
        {
          friend_id: string
          i_follow: boolean
          follows_me: boolean
          dm_count: number
          last_dm_at: Date | null
          met_count: number
          last_met_at: Date | null
          email_count: number
          last_email_at: Date | null
          in_contacts: boolean
          target_follows_friend: boolean | null
          friend_follows_target: boolean | null
        }[]
      >`select * from paths_to(${user}, ${target})`)
      return rows.map(
        (row): PathRow => ({
          friend_id: row.friend_id,
          i_follow: row.i_follow,
          follows_me: row.follows_me,
          dm_count: row.dm_count,
          last_dm_at: row.last_dm_at?.toISOString() ?? null,
          met_count: row.met_count,
          last_met_at: row.last_met_at?.toISOString() ?? null,
          email_count: row.email_count,
          last_email_at: row.last_email_at?.toISOString() ?? null,
          in_contacts: row.in_contacts,
          target_follows_friend: row.target_follows_friend,
          friend_follows_target: row.friend_follows_target,
        }),
      )
    },

    async connectedBefore(friend, target) {
      const [row] = await withTimeout(sql, (tx) => tx<{ connected: boolean }[]>`
        select exists (
          select 1 from intros
          where friend_id = ${friend} and target_id = ${target} and status = 'connected'
        ) as connected`)
      return row.connected
    },

    async history(person) {
      // Open asks and the last ask count the person as friend or target; the yes
      // rate counts only their answers as a friend.
      const [row] = await withTimeout(sql, (tx) => tx<
        { open_asks: number; last_asked_at: Date | null; yes_count: number; answered_count: number }[]
      >`
        select count(*) filter (where awaiting_id = ${person})::int as open_asks,
               greatest(max(friend_asked_at) filter (where friend_id = ${person}),
                        max(target_asked_at) filter (where target_id = ${person})) as last_asked_at,
               count(*) filter (where friend_id = ${person} and friend_answer = 'yes')::int as yes_count,
               count(*) filter (where friend_id = ${person} and friend_answer is not null)::int as answered_count
        from intros
        where friend_id = ${person} or target_id = ${person}`)
      return {
        open_asks: row.open_asks,
        last_asked_at: row.last_asked_at?.toISOString() ?? null,
        yes_count: row.yes_count,
        answered_count: row.answered_count,
      }
    },

    async isUser(person) {
      const [row] = await withTimeout(sql, (tx) => tx<{ is_user: boolean }[]>`
        select exists (select 1 from users where person_id = ${person}) as is_user`)
      return row.is_user
    },

    async name(person) {
      const [row] = await withTimeout(sql, (tx) => tx<{ name: string | null; handle: string | null }[]>`
        select p.name,
               (select h.handle from handles h where h.person_id = p.id
                order by h.followers desc nulls last, h.platform, h.handle limit 1) as handle
        from people p
        where p.id = ${person}`)
      const name = row?.name?.trim()
      if (name) return name
      if (row?.handle) return `@${row.handle}`
      return "Someone"
    },
  }
}
