import { createHash, randomUUID } from "node:crypto"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { addressOf, userColumn, userColumnFor } from "@/lib/db/user-address"
import {
  IntroChanged,
  OpenAskConflict,
  type AccountRow,
  type ChatRow,
  type HandleRow,
  type IntroRow,
  type JobRow,
  type LiveStore,
  type MessageAttachment,
  type MessageRow,
  type PersonRow,
  type RequestRow,
  type ToolCallRow,
  type UserRow,
} from "@/lib/db/memory"

type Sql = postgres.Sql | postgres.TransactionSql

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const messageFields = (q: Sql) => q`
  m.id, m.chat_id, m.sender_id, m.direction, m.body, m.attachments,
  coalesce(i.app_id, m.intro_id::text) as intro_id, m.linq_message_id, m.created_at`

type PgError = { code?: string; constraint_name?: string }

const globalPg = globalThis as unknown as { __stanosPgStore?: LiveStore }
const jobLeases = new Map<string, string>()

/** One Postgres store per process, on the shared client. */
export function postgresStore(): LiveStore {
  const current = globalPg.__stanosPgStore
  if (!current || typeof current.accountRows !== "function") globalPg.__stanosPgStore = createPostgresStore(db())
  return globalPg.__stanosPgStore!
}

/**
 * Store over the tables in docs/2-data-model.md. Callers can await every method;
 * the in-memory store returns plain values and still works with the same awaits.
 */
export function createPostgresStore(sql: Sql): LiveStore {
  const json = (value: unknown) => sql.json(value as postgres.JSONValue)

  return {
    async claimEvent(eventId) {
      const inserted = await sql`
        insert into webhook_deliveries (delivery_id) values (${eventId})
        on conflict do nothing`
      return inserted.count === 1
    },

    async releaseEvent(eventId) {
      await sql`delete from webhook_deliveries where delivery_id = ${eventId}`
    },

    async findUserByPhone(phone) {
      const reach = userColumn(phone)
      if (!reach) return null
      const [row] = await sql<UserDb[]>`select ${sql(USER_COLUMNS)} from users where ${sql(reach.column)} = ${reach.value}`
      return row ? mapUser(row) : null
    },

    async createUser({ phone }) {
      const reach = userColumnFor(phone)
      const insert = () => transaction(sql, async (tx) => {
        const [existing] = await tx<UserDb[]>`select ${tx(USER_COLUMNS)} from users where ${tx(reach.column)} = ${reach.value}`
        if (existing) {
          const person = await personById(tx, existing.person_id)
          if (!person) throw new Error(`user ${existing.id} is missing a person`)
          return { user: mapUser(existing), person }
        }
        const [person] = await tx<PersonDb[]>`
          insert into people (name) values (null)
          returning ${tx(PERSON_COLUMNS)}`
        const [user] = await tx<UserDb[]>`
          insert into users ${tx({ person_id: person.id, [reach.column]: reach.value })}
          returning ${tx(USER_COLUMNS)}`
        return { user: mapUser(user), person: mapPerson(person) }
      })
      try {
        return await insert()
      } catch (error) {
        // A unique violation aborts the transaction, so the other instance's row is read in a new one.
        if (!isUnique(error)) throw error
        return insert()
      }
    },

    async findChatByLinqId(linqChatId) {
      const [row] = await sql<ChatDb[]>`select ${sql(CHAT_COLUMNS)} from chats where linq_chat_id = ${linqChatId}`
      return row ? mapChat(row) : null
    },

    async findDmByUser(userId) {
      const [row] = await sql<ChatDb[]>`
        select ${sql(CHAT_COLUMNS)} from chats where kind = 'dm' and user_id = ${userId}`
      return row ? mapChat(row) : null
    },

    async createChat({ linqChatId, kind, userId }) {
      if (!userId) throw new Error("chat requires user_id")
      const existing = await this.findChatByLinqId(linqChatId)
      if (existing) return existing
      // One DM per user. A later Linq chat id for the same person stays on that row.
      if (kind === "dm") {
        const dm = await this.findDmByUser(userId)
        if (dm) return retargetDm(sql, dm, linqChatId)
      }
      try {
        // Savepoint when this store is already inside a transaction, so a unique
        // violation does not abort the caller's transaction.
        return await transaction(sql, async (tx) => {
          const [row] = await tx<ChatDb[]>`
            insert into chats (linq_chat_id, kind, user_id) values (${linqChatId}, ${kind}, ${userId})
            returning ${tx(CHAT_COLUMNS)}`
          return mapChat(row)
        })
      } catch (error) {
        if (!isUnique(error)) throw error
        const raced = await this.findChatByLinqId(linqChatId)
        if (raced) return raced
        if (kind === "dm") {
          const dm = await this.findDmByUser(userId)
          if (dm) return retargetDm(sql, dm, linqChatId)
        }
        throw error
      }
    },

    async findMessageByLinqId(linqMessageId) {
      const [row] = await sql<MessageDb[]>`
        select ${messageFields(sql)} from messages m
        left join intros i on i.id = m.intro_id
        where m.linq_message_id = ${linqMessageId}`
      return row ? mapMessage(row) : null
    },

    async insertMessage(input) {
      const existing = await this.findMessageByLinqId(input.linqMessageId)
      if (existing) return existing
      if ((input.direction === "out") !== (input.senderId == null)) {
        throw new Error("outbound messages cannot have a sender_id, and inbound messages need one")
      }
      const introId = await introUuid(sql, input.introId ?? null)
      const [row] = await sql<MessageDb[]>`
        insert into messages (chat_id, sender_id, direction, body, attachments, intro_id, linq_message_id, created_at)
        values (
          ${input.chatId}, ${input.senderId}, ${input.direction}, ${input.body},
          ${json(input.attachments ?? [])}, ${introId}, ${input.linqMessageId},
          ${input.createdAt ? new Date(input.createdAt) : sql`now()`}
        )
        returning id, chat_id, sender_id, direction, body, attachments, intro_id, linq_message_id, created_at`
      return mapMessage({ ...row, intro_id: input.introId ?? null })
    },

    async deleteMessageByLinqId(linqMessageId) {
      await sql`delete from messages where linq_message_id = ${linqMessageId}`
    },

    async clearStanThread(userId) {
      const rows = await sql<{ id: string }[]>`
        delete from messages m
        using chats c
        where m.chat_id = c.id and c.user_id = ${userId} and m.intro_id is null
        returning m.id`
      return rows.length
    },

    async listMessages(chatId, limit) {
      const rows = await sql<MessageDb[]>`
        select ${messageFields(sql)} from (
          select * from messages where chat_id = ${chatId} order by created_at desc limit ${limit}
        ) m
        left join intros i on i.id = m.intro_id
        order by m.created_at asc`
      return rows.map(mapMessage)
    },

    async listOpenRequests(userId) {
      const rows = await sql<RequestDb[]>`
        select ${sql(REQUEST_COLUMNS)} from requests
        where user_id = ${userId} and status = 'open' order by created_at asc`
      return rows.map(mapRequest)
    },

    async findRequest(id) {
      const [row] = await sql<RequestDb[]>`select ${sql(REQUEST_COLUMNS)} from requests where id = ${id}`
      return row ? mapRequest(row) : null
    },

    async updateRequest(id, patch) {
      const current = await this.findRequest(id)
      if (!current) return null
      const next = { ...current, ...patch }
      const [row] = await sql<RequestDb[]>`
        update requests set text = ${next.text}, goal = ${json(next.goal ?? {})}, status = ${next.status}
        where id = ${id}
        returning ${sql(REQUEST_COLUMNS)}`
      return mapRequest(row)
    },

    async insertRequest({ userId, text, goal }) {
      const [row] = await sql<RequestDb[]>`
        insert into requests (user_id, text, goal) values (${userId}, ${text}, ${json(goal ?? {})})
        returning ${sql(REQUEST_COLUMNS)}`
      return mapRequest(row)
    },

    async listOpenIntros(userId) {
      const rows = await sql<IntroDb[]>`
        select ${sql(INTRO_COLUMNS)} from intros
        where user_id = ${userId}
          and status not in ('connected', 'declined', 'expired', 'skipped')
        order by created_at asc`
      return rows.map(mapIntro)
    },

    async insertIntro(row) {
      const stored = storageId(row.id)
      const existing = await this.findIntro(row.id)
      if (existing) return existing
      await assertIntro(sql, row)
      await ensurePeople(sql, [row.friend_id, row.target_id])
      try {
        return await transaction(sql, async (tx) => {
        const [inserted] = await tx<IntroDb[]>`
          insert into intros (
            id, app_id, request_id, user_id, friend_id, target_id, score, reason, channel, status,
            user_yes_at, friend_asked_at, friend_answer, target_asked_at, target_answer, chat_id,
            draft, relay, relay_reason, waiting_since, signals, link_code
          ) values (
            ${stored.id}, ${row.id}, ${row.request_id}, ${row.user_id}, ${row.friend_id}, ${row.target_id},
            ${row.score}, ${row.reason}, ${row.channel}, ${row.status},
            ${at(row.user_yes_at)}, ${at(row.friend_asked_at)}, ${row.friend_answer},
            ${at(row.target_asked_at)}, ${row.target_answer}, ${row.chat_id},
            ${row.draft}, ${row.relay ?? null}, ${row.relay_reason ?? null}, ${at(row.waiting_since)},
            ${row.signals ? json(row.signals) : null}, ${row.link_code ?? null}
          )
          returning ${tx(INTRO_COLUMNS)}`
        return mapIntro(inserted)
        })
      } catch (error) {
        const mapped = mapAskConflict(error, row)
        if (mapped instanceof OpenAskConflict) throw mapped
        if (isIntroIdentityConflict(error)) {
          const saved = await this.findIntro(row.id)
          if (saved) return saved
        }
        throw mapped
      }
    },

    async updateIntro(id, patch, expected) {
      const current = await this.findIntro(id)
      if (!current) throw new Error(`missing intro ${id}`)
      const next = { ...current, ...patch, id: current.id }
      await assertIntro(sql, next)
      await ensurePeople(sql, [next.friend_id, next.target_id])
      const stored = storageId(next.id)
      const status = expected?.status ?? current.status
      const relay = expected ? (expected.relay ?? null) : (current.relay ?? null)
      try {
        const [row] = await sql<IntroDb[]>`
          update intros set
            request_id = ${next.request_id}, friend_id = ${next.friend_id}, target_id = ${next.target_id},
            score = ${next.score}, reason = ${next.reason}, channel = ${next.channel}, status = ${next.status},
            user_yes_at = ${at(next.user_yes_at)}, friend_asked_at = ${at(next.friend_asked_at)},
            friend_answer = ${next.friend_answer}, target_asked_at = ${at(next.target_asked_at)},
            target_answer = ${next.target_answer}, chat_id = ${next.chat_id}, draft = ${next.draft},
            relay = ${next.relay ?? null}, relay_reason = ${next.relay_reason ?? null},
            waiting_since = ${at(next.waiting_since)},
            signals = ${next.signals ? json(next.signals) : null}, link_code = ${next.link_code ?? null}
          where (app_id = ${current.id} or (app_id is null and id = ${stored.id}))
            and status = ${status}
            and relay is not distinct from ${relay}
          returning ${sql(INTRO_COLUMNS)}`
        if (!row) throw new IntroChanged(id)
        return mapIntro(row)
      } catch (error) {
        if (error instanceof IntroChanged) throw error
        throw mapAskConflict(error, next)
      }
    },

    async leaseIntro(id) {
      const stored = storageId(id)
      const rows = await sql`
        update intros set send_lease = now() + interval '30 minutes'
        where (app_id = ${id} or (app_id is null and id = ${stored.id}) or id = ${stored.id})
          and (send_lease is null or send_lease < now())`
      return rows.count > 0
    },

    async releaseIntro(id) {
      const stored = storageId(id)
      await sql`
        update intros set send_lease = null
        where app_id = ${id} or (app_id is null and id = ${stored.id}) or id = ${stored.id}`
    },

    async findIntro(id) {
      const stored = storageId(id)
      const [row] = await sql<IntroDb[]>`
        select ${sql(INTRO_COLUMNS)} from intros
        where app_id = ${id} or (app_id is null and id = ${stored.id}) or id = ${stored.id}`
      return row ? mapIntro(row) : null
    },

    async listIntros() {
      const rows = await sql<IntroDb[]>`select ${sql(INTRO_COLUMNS)} from intros order by created_at asc`
      return rows.map(mapIntro)
    },

    async findUserById(id) {
      const [row] = await sql<UserDb[]>`select ${sql(USER_COLUMNS)} from users where id = ${id}`
      return row ? mapUser(row) : null
    },

    async findUserByPersonId(personId) {
      const [row] = await sql<UserDb[]>`select ${sql(USER_COLUMNS)} from users where person_id = ${personId}`
      return row ? mapUser(row) : null
    },

    async forgetPhone(phone) {
      const reach = userColumn(phone)
      if (!reach) return 0
      const owners = await sql<{ person_id: string }[]>`select person_id from users where ${sql(reach.column)} = ${reach.value}`
      if (!owners.length) return 0
      await sql`delete from handles where person_id in ${sql(owners.map((row) => row.person_id))}`
      const deleted = await sql`delete from users where ${sql(reach.column)} = ${reach.value}`
      return deleted.count
    },

    async adoptUser(input) {
      const reach = userColumnFor(input.phone)
      if (input.replace) {
        await sql`delete from users where ${sql(reach.column)} = ${reach.value} and person_id <> ${input.personId}`
      }
      const [existing] = await sql<UserDb[]>`
        select ${sql(USER_COLUMNS)} from users where ${sql(reach.column)} = ${reach.value} or person_id = ${input.personId}`
      if (existing) return mapUser(existing)
      await sql`
        insert into people (id, name) values (${input.personId}, ${input.name})
        on conflict (id) do nothing`
      const [user] = await sql<UserDb[]>`
        insert into users ${sql({ id: input.userId ?? randomUUID(), person_id: input.personId, [reach.column]: reach.value, name: input.name })}
        returning ${sql(USER_COLUMNS)}`
      return mapUser(user)
    },

    async renameUser(userId, name) {
      const [user] = await sql<UserDb[]>`
        update users set name = ${name} where id = ${userId}
        returning ${sql(USER_COLUMNS)}`
      if (!user) return null
      await sql`update people set name = ${name} where id = ${user.person_id}`
      return mapUser(user)
    },

    async updateUser(id, patch) {
      const current = await this.findUserById(id)
      if (!current) return null
      const name = patch.name !== undefined ? patch.name : current.name
      const email = patch.email !== undefined ? (patch.email ? patch.email.toLowerCase() : null) : (current.email ?? null)
      const salt = patch.password ? patch.password.salt : (current.password_salt ?? null)
      const hash = patch.password ? patch.password.hash : (current.password_hash ?? null)
      const skipped = patch.socialsSkipped ? true : (current.socials_skipped ?? false)
      const [user] = await sql<UserDb[]>`
        update users set
          name = ${name}, email = ${email}, password_salt = ${salt}, password_hash = ${hash},
          socials_skipped = ${skipped}
        where id = ${id}
        returning ${sql(USER_COLUMNS)}`
      if (patch.name !== undefined) await sql`update people set name = ${name} where id = ${user.person_id}`
      return mapUser(user)
    },

    async setHandles(personId, next) {
      await transaction(sql, async (tx) => {
        await tx`delete from handles where person_id = ${personId}`
        for (const handle of next) {
          const normalized = handle.handle.replace(/^@/, "").toLowerCase()
          await tx`
            insert into handles (platform, handle, person_id, followers, platform_user_id)
            values (${handle.platform}, ${normalized}, ${personId}, ${handle.followers ?? null}, ${handle.platformUserId ?? null})
            on conflict (platform, handle) do update set
              followers = coalesce(excluded.followers, handles.followers),
              platform_user_id = coalesce(excluded.platform_user_id, handles.platform_user_id),
              updated_at = now()
            where handles.person_id = excluded.person_id`
        }
      })
    },

    async listHandles(personId) {
      const rows = await sql<HandleRow[]>`
        select person_id, platform, handle, followers, platform_user_id
        from handles where person_id = ${personId} order by platform, handle`
      return rows
    },

    async upsertPerson(row) {
      const [saved] = await sql<PersonDb[]>`
        insert into people (id, name, bio, city, org, role, refreshed_at)
        values (${row.id}, ${row.name}, ${row.bio}, ${row.city}, ${row.org}, ${row.role}, ${at(row.refreshed_at)})
        on conflict (id) do update set
          name = excluded.name, bio = excluded.bio, city = excluded.city,
          org = excluded.org, role = excluded.role, refreshed_at = excluded.refreshed_at
        returning ${sql(PERSON_COLUMNS)}`
      return mapPerson(saved)
    },

    async upsertAccount(input) {
      const [row] = await sql<AccountRow[]>`
        insert into accounts (user_id, provider, external_id, status)
        values (${input.userId}, ${input.provider}, ${input.externalId}, 'active')
        on conflict (user_id, provider) do update set
          external_id = excluded.external_id, status = 'active', connected_at = now()
        returning user_id, provider, external_id, status, connected_at`
      return { ...row, connected_at: iso(row.connected_at as unknown as Date) ?? row.connected_at }
    },

    async revokeAccount(userId, provider) {
      const [row] = await sql<AccountDb[]>`
        update accounts set status = 'revoked'
        where user_id = ${userId} and provider = ${provider} and status = 'active'
        returning user_id, provider, external_id, status, connected_at`
      return row ? { ...row, connected_at: iso(row.connected_at) ?? "" } : null
    },

    async listAccounts(userId) {
      const rows = await sql<AccountDb[]>`
        select user_id, provider, external_id, status, connected_at
        from accounts where user_id = ${userId} and status = 'active' order by provider`
      return rows.map((row) => ({ ...row, connected_at: iso(row.connected_at) ?? "" }))
    },

    async enqueueJob(input) {
      const [row] = await sql<JobDb[]>`
        insert into jobs (kind, user_id, run_at, payload)
        values (${input.kind}, ${input.userId}, ${new Date(input.runAt)}, ${json(input.payload ?? {})})
        returning id, kind, user_id, run_at, payload, done_at, created_at`
      return mapJob(row)
    },

    async listDueJobs(now) {
      // One job, held for an hour, with a token only this worker can complete.
      // A signup scrape can outlast a short lease; the next cron must not send it too.
      const token = randomUUID()
      const rows = await sql<JobDb[]>`
        update jobs set run_at = now() + interval '60 minutes', lease_id = ${token}
        where id = (
          select id from jobs
          where done_at is null and run_at <= ${new Date(now)}
          order by run_at
          for update skip locked
          limit 1
        )
        returning id, kind, user_id, run_at, payload, done_at, created_at`
      for (const row of rows) jobLeases.set(row.id, token)
      return rows.map(mapJob)
    },

    async completeJob(id, at) {
      const token = jobLeases.get(id)
      if (token) {
        await sql`update jobs set done_at = ${new Date(at)} where id = ${id} and lease_id = ${token}`
        jobLeases.delete(id)
        return
      }
      await sql`update jobs set done_at = ${new Date(at)} where id = ${id} and done_at is null`
    },

    async accountRows(userId) {
      const personIds = sql`
        select target_id as id from intros where user_id = ${userId}
        union
        select friend_id as id from intros where user_id = ${userId} and friend_id is not null`
      const [chats, messages, requests, intros, people, handles] = await Promise.all([
        sql<ChatDb[]>`select ${sql(CHAT_COLUMNS)} from chats where user_id = ${userId} order by created_at`,
        sql<MessageDb[]>`
          select ${messageFields(sql)} from messages m
          left join intros i on i.id = m.intro_id
          where m.chat_id in (select id from chats where user_id = ${userId})
          order by m.created_at`,
        sql<RequestDb[]>`select ${sql(REQUEST_COLUMNS)} from requests where user_id = ${userId} order by created_at`,
        sql<IntroDb[]>`select ${sql(INTRO_COLUMNS)} from intros where user_id = ${userId} order by created_at`,
        sql<PersonDb[]>`select ${sql(PERSON_COLUMNS)} from people where id in (${personIds})`,
        sql<HandleRow[]>`select person_id, platform, handle, followers, platform_user_id from handles where person_id in (${personIds})`,
      ])
      return {
        chats: chats.map(mapChat),
        messages: messages.map(mapMessage),
        requests: requests.map(mapRequest),
        intros: intros.map(mapIntro),
        people: people.map(mapPerson),
        handles,
      }
    },

    async insertToolCall(input) {
      if (input.requestId) {
        const request = await this.findRequest(input.requestId)
        if (!request || request.user_id !== input.userId) throw new Error("tool call request_id must belong to the user")
      }
      const [row] = await sql<ToolDb[]>`
        insert into tool_calls (user_id, request_id, tool, input)
        values (${input.userId}, ${input.requestId}, ${input.tool}, ${json(input.input ?? {})})
        returning id, user_id, request_id, tool, input, site, created_at`
      return mapTool(row)
    },

    async snapshot() {
      const [people, users, chats, messages, requests, intros, accounts, jobs, toolCalls, handles, claimed] = await Promise.all([
        sql<PersonDb[]>`select ${sql(PERSON_COLUMNS)} from people order by created_at`,
        sql<UserDb[]>`select ${sql(USER_COLUMNS)} from users order by created_at`,
        sql<ChatDb[]>`select ${sql(CHAT_COLUMNS)} from chats order by created_at`,
        sql<MessageDb[]>`
          select ${messageFields(sql)} from messages m
          left join intros i on i.id = m.intro_id
          order by m.created_at`,
        sql<RequestDb[]>`select ${sql(REQUEST_COLUMNS)} from requests order by created_at`,
        sql<IntroDb[]>`select ${sql(INTRO_COLUMNS)} from intros order by created_at`,
        sql<AccountDb[]>`select user_id, provider, external_id, status, connected_at from accounts`,
        sql<JobDb[]>`select id, kind, user_id, run_at, payload, done_at, created_at from jobs order by created_at`,
        sql<ToolDb[]>`select id, user_id, request_id, tool, input, site, created_at from tool_calls order by created_at`,
        sql<HandleRow[]>`select person_id, platform, handle, followers, platform_user_id from handles`,
        sql<{ delivery_id: string }[]>`select delivery_id from webhook_deliveries order by received_at`,
      ])
      return {
        people: people.map(mapPerson),
        users: users.map(mapUser),
        chats: chats.map(mapChat),
        messages: messages.map(mapMessage),
        requests: requests.map(mapRequest),
        intros: intros.map(mapIntro),
        accounts: accounts.map((row) => ({ ...row, connected_at: iso(row.connected_at) ?? "" })),
        jobs: jobs.map(mapJob),
        toolCalls: toolCalls.map(mapTool),
        handles,
        claimed: claimed.map((row) => row.delivery_id),
      }
    },
  }
}

const USER_COLUMNS = ["id", "person_id", "phone", "imessage_email", "x_user_id", "web_token", "name", "city", "email", "password_salt", "password_hash", "socials_skipped", "created_at"] as const
const PERSON_COLUMNS = ["id", "name", "bio", "city", "org", "role", "refreshed_at"] as const
const CHAT_COLUMNS = ["id", "linq_chat_id", "kind", "user_id", "created_at"] as const
const REQUEST_COLUMNS = ["id", "user_id", "text", "goal", "status", "created_at"] as const
const INTRO_COLUMNS = [
  "id", "app_id", "user_id", "request_id", "friend_id", "target_id", "score", "reason", "status", "channel",
  "user_yes_at", "friend_asked_at", "friend_answer", "target_asked_at", "target_answer", "chat_id", "draft",
  "relay", "relay_reason", "waiting_since", "signals", "link_code",
] as const

type UserDb = {
  id: string
  person_id: string
  phone: string | null
  imessage_email: string | null
  x_user_id: string | null
  web_token: string | null
  name: string | null
  city: string | null
  email: string | null
  password_salt: string | null
  password_hash: string | null
  socials_skipped: boolean
  created_at: Date
}
type PersonDb = {
  id: string
  name: string | null
  bio: string | null
  city: string | null
  org: string | null
  role: string | null
  refreshed_at: Date | null
}
type ChatDb = { id: string; linq_chat_id: string; kind: "dm" | "group"; user_id: string; created_at: Date }
type MessageDb = {
  id: string
  chat_id: string
  sender_id: string | null
  direction: "in" | "out"
  body: string
  attachments: MessageAttachment[]
  intro_id: string | null
  linq_message_id: string
  created_at: Date
}
type RequestDb = { id: string; user_id: string; text: string; goal: unknown; status: RequestRow["status"]; created_at: Date }
type IntroDb = Omit<IntroRow, "id" | "user_yes_at" | "friend_asked_at" | "target_asked_at" | "waiting_since"> & {
  id: string
  app_id: string | null
  user_yes_at: Date | null
  friend_asked_at: Date | null
  target_asked_at: Date | null
  waiting_since: Date | null
}
type AccountDb = Omit<AccountRow, "connected_at"> & { connected_at: Date }
type JobDb = Omit<JobRow, "run_at" | "done_at" | "created_at"> & { run_at: Date; done_at: Date | null; created_at: Date }
type ToolDb = Omit<ToolCallRow, "created_at"> & { created_at: Date }

async function retargetDm(sql: Sql, dm: ChatRow, linqChatId: string): Promise<ChatRow> {
  if (dm.linq_chat_id === linqChatId) return dm
  try {
    return await transaction(sql, async (tx) => {
      const [row] = await tx<ChatDb[]>`
        update chats set linq_chat_id = ${linqChatId} where id = ${dm.id}
        returning ${tx(CHAT_COLUMNS)}`
      return row ? mapChat(row) : dm
    })
  } catch (error) {
    if (!isUnique(error)) throw error
    const [row] = await sql<ChatDb[]>`select ${sql(CHAT_COLUMNS)} from chats where linq_chat_id = ${linqChatId}`
    return row ? mapChat(row) : dm
  }
}

function transaction<T>(sql: Sql, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  if ("end" in sql) return (sql as postgres.Sql).begin(fn)
  return (sql as postgres.TransactionSql).savepoint(fn)
}

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : value
}

function at(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null
}

function storageId(id: string): { id: string } {
  if (UUID_RE.test(id)) return { id }
  const hex = createHash("sha256").update(id).digest("hex")
  return { id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}` }
}

function mapUser(row: UserDb): UserRow {
  return {
    id: row.id,
    person_id: row.person_id,
    phone: addressOf(row),
    name: row.name,
    city: row.city,
    email: row.email,
    password_salt: row.password_salt,
    password_hash: row.password_hash,
    socials_skipped: row.socials_skipped || undefined,
    created_at: iso(row.created_at) ?? "",
  }
}

function mapPerson(row: PersonDb): PersonRow {
  return { ...row, refreshed_at: iso(row.refreshed_at) }
}

function mapChat(row: ChatDb): ChatRow {
  return { ...row, created_at: iso(row.created_at) ?? "" }
}

function mapMessage(row: MessageDb): MessageRow {
  return {
    ...row,
    attachments: row.attachments ?? [],
    created_at: iso(row.created_at) ?? "",
  }
}

function mapRequest(row: RequestDb): RequestRow {
  const goal = row.goal && typeof row.goal === "object" && Object.keys(row.goal as object).length === 0 ? null : row.goal
  return { ...row, goal, created_at: iso(row.created_at) ?? "" }
}

function mapIntro(row: IntroDb): IntroRow {
  const { app_id, id, user_yes_at, friend_asked_at, target_asked_at, waiting_since, ...rest } = row
  return {
    ...rest,
    id: app_id ?? id,
    user_yes_at: iso(user_yes_at),
    friend_asked_at: iso(friend_asked_at),
    target_asked_at: iso(target_asked_at),
    waiting_since: iso(waiting_since),
  }
}

async function introUuid(sql: Sql, id: string | null): Promise<string | null> {
  if (!id) return null
  const stored = storageId(id)
  const [row] = await sql<{ id: string }[]>`
    select id from intros where app_id = ${id} or id = ${stored.id}`
  return row?.id ?? null
}

function mapJob(row: JobDb): JobRow {
  return { ...row, run_at: iso(row.run_at) ?? "", done_at: iso(row.done_at), created_at: iso(row.created_at) ?? "" }
}

function mapTool(row: ToolDb): ToolCallRow {
  return { ...row, created_at: iso(row.created_at) ?? "" }
}

async function personById(sql: postgres.TransactionSql, id: string): Promise<PersonRow | null> {
  const [row] = await sql<PersonDb[]>`select ${sql(PERSON_COLUMNS)} from people where id = ${id}`
  return row ? mapPerson(row) : null
}

async function assertIntro(sql: Sql, row: IntroRow): Promise<void> {
  if (!row.request_id) throw new Error("intro requires request_id")
  if (typeof row.score !== "number" || row.score < 0) throw new Error("intro requires score")
  if (typeof row.reason !== "string") throw new Error("intro requires reason")
  const [request] = await sql<{ user_id: string }[]>`select user_id from requests where id = ${row.request_id}`
  if (!request || request.user_id !== row.user_id) throw new Error("intro request_id must belong to the intro's user")
  if (row.chat_id) {
    const [chat] = await sql<{ user_id: string }[]>`select user_id from chats where id = ${row.chat_id}`
    if (!chat || chat.user_id !== row.user_id) throw new Error("intro chat_id must belong to the intro's user")
  }
}

async function ensurePeople(sql: Sql, ids: Array<string | null | undefined>): Promise<void> {
  for (const id of ids) {
    if (!id) continue
    await sql`insert into people (id) values (${id}) on conflict (id) do nothing`
  }
}

function isIntroIdentityConflict(error: unknown): boolean {
  const pg = error as PgError
  return pg?.code === "23505" && (pg.constraint_name === "intros_pkey" || pg.constraint_name === "intros_app_id_key")
}

function isUnique(error: unknown): boolean {
  return (error as PgError)?.code === "23505"
}

function mapAskConflict(error: unknown, row: Pick<IntroRow, "status" | "friend_id" | "target_id">): unknown {
  const pg = error as PgError
  if (pg?.code === "23505" && pg.constraint_name === "intros_one_open_ask_per_person") {
    const awaiting = row.status === "asking_friend" ? row.friend_id : row.status === "asking_target" ? row.target_id : null
    return new OpenAskConflict(awaiting ?? "unknown")
  }
  return error
}
