import { randomUUID } from "node:crypto"
import { usesPostgres } from "@/lib/cache"
import { postgresStore } from "@/lib/db/postgres-store"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { IntroSignals } from "@/lib/tools/types"

export type PersonRow = {
  id: string
  name: string | null
  bio: string | null
  city: string | null
  org: string | null
  role: string | null
  refreshed_at: string | null
}

export type UserRow = {
  id: string
  person_id: string
  phone: string
  name: string | null
  city: string | null
  email?: string | null
  password_salt?: string | null
  password_hash?: string | null
  socials_skipped?: boolean
  created_at: string
}

export type ChatRow = {
  id: string
  linq_chat_id: string
  kind: "dm" | "group"
  /** The user in a dm. For a group, the user whose request it was. */
  user_id: string
  created_at: string
}

export type MessageAttachment = {
  type: "image"
  url: string
  id: string | null
  mime_type: string | null
}

/** Postgres unique_violation. A person already has an open ask. */
export class OpenAskConflict extends Error {
  readonly code = "23505"
  constructor(personId: string) {
    super(`person ${personId} already has an open ask`)
    this.name = "OpenAskConflict"
  }
}

/** The intro's status or relay changed between read and write, so this caller lost the claim. */
export class IntroChanged extends Error {
  constructor(id: string) {
    super(`intro ${id} was updated by someone else`)
    this.name = "IntroChanged"
  }
}

export type MessageRow = {
  id: string
  chat_id: string
  sender_id: string | null
  direction: "in" | "out"
  body: string
  attachments: MessageAttachment[]
  intro_id: string | null
  linq_message_id: string
  created_at: string
}

export type RequestRow = {
  id: string
  user_id: string
  text: string
  goal: unknown | null
  status: "open" | "done" | "cancelled"
  created_at: string
}

export type IntroStatus =
  | "proposed"
  | "reviewing"
  | "approved"
  | "asking_friend"
  | "waiting_target"
  | "asking_target"
  | "connected"
  | "declined"
  | "expired"
  | "skipped"

export type IntroRow = {
  id: string
  user_id: string
  request_id: string
  friend_id: string | null
  target_id: string
  score: number
  reason: string
  status: IntroStatus
  channel: "imessage" | "x_dm" | "manual" | null
  user_yes_at: string | null
  friend_asked_at: string | null
  friend_answer: "yes" | "no" | null
  target_asked_at: string | null
  target_answer: "yes" | "no" | null
  chat_id: string | null
  draft: string | null
  /**
   * After the target declines or goes quiet, the friend chooses whether the requester hears
   * about it: "queued" = prompt not yet delivered (retried by the job runner), "pending" =
   * friend has been asked, "told" = friend said to tell them, "kept" = friend said not to.
   */
  relay?: "queued" | "pending" | "told" | "kept" | null
  relay_reason?: "declined" | "expired" | "never_sent" | null
  /** When the intro started waiting for a busy target (waiting_target); expiry counts from here. */
  waiting_since?: string | null
  /** Ranking's four factors at proposal time (intros.signals); null if not proposed by ranking. */
  signals?: IntroSignals | null
  /** Tracked-link code for Stan sale attribution (intros.link_code). */
  link_code?: string | null
}

export type AccountRow = {
  user_id: string
  provider: string
  external_id: string
  status: "active" | "revoked"
  connected_at: string
}

export type HandleRow = {
  person_id: string
  platform: string
  handle: string
  followers: number | null
  platform_user_id: string | null
}

export type JobRow = {
  id: string
  kind: "scrape" | "slow_tool" | "reminder"
  user_id: string
  run_at: string
  payload: unknown
  done_at: string | null
  created_at: string
}

export type ToolCallRow = {
  id: string
  user_id: string
  request_id: string | null
  tool: string
  input: unknown
  site: string | null
  created_at: string
}

const CLOSED_INTRO = new Set(["connected", "declined", "expired", "skipped"])

/** Same person the generated `intros.awaiting_id` column uses. */
function awaitingPerson(intro: Pick<IntroRow, "status" | "friend_id" | "target_id">): string | null {
  if (intro.status === "asking_friend") return intro.friend_id
  if (intro.status === "asking_target") return intro.target_id
  return null
}

function assertIntro(
  row: IntroRow,
  requests: RequestRow[],
  chats: ChatRow[],
  intros: IntroRow[],
  selfId: string | null,
): void {
  if (!row.request_id) throw new Error("intro requires request_id")
  if (typeof row.score !== "number" || row.score < 0) throw new Error("intro requires score")
  if (typeof row.reason !== "string") throw new Error("intro requires reason")
  const request = requests.find((item) => item.id === row.request_id)
  if (!request || request.user_id !== row.user_id) throw new Error("intro request_id must belong to the intro's user")
  if (row.chat_id) {
    const chat = chats.find((item) => item.id === row.chat_id)
    if (!chat || chat.user_id !== row.user_id) throw new Error("intro chat_id must belong to the intro's user")
  }
  const awaiting = awaitingPerson(row)
  if (!awaiting) return
  const taken = intros.some((intro) => intro.id !== (selfId ?? row.id) && awaitingPerson(intro) === awaiting)
  if (taken) throw new OpenAskConflict(awaiting)
}

export type Store = {
  claimEvent(eventId: string): boolean
  releaseEvent(eventId: string): void
  findUserByPhone(phone: string): UserRow | null
  /** Testing: forget the user on this phone (their row and handles), so they start over. */
  forgetPhone(phone: string): number
  createUser(input: { phone: string }): { user: UserRow; person: PersonRow }
  findChatByLinqId(linqChatId: string): ChatRow | null
  findDmByUser(userId: string): ChatRow | null
  createChat(input: { linqChatId: string; kind: "dm" | "group"; userId: string }): ChatRow
  findMessageByLinqId(linqMessageId: string): MessageRow | null
  insertMessage(input: {
    chatId: string
    senderId: string | null
    direction: "in" | "out"
    body: string
    linqMessageId: string
    introId?: string | null
    attachments?: MessageAttachment[]
    createdAt?: string
  }): MessageRow
  deleteMessageByLinqId(linqMessageId: string): void
  /** Drop the user's own StanOS thread. Introduction threads stay. */
  clearStanThread(userId: string): number
  listMessages(chatId: string, limit: number): MessageRow[]
  listOpenRequests(userId: string): RequestRow[]
  findRequest(id: string): RequestRow | null
  updateRequest(id: string, patch: Partial<Pick<RequestRow, "text" | "goal" | "status">>): RequestRow | null
  insertRequest(input: { userId: string; text: string; goal?: unknown }): RequestRow
  listOpenIntros(userId: string): IntroRow[]
  insertIntro(row: IntroRow): IntroRow
  updateIntro(id: string, patch: Partial<IntroRow>, expected?: { status: IntroStatus; relay?: IntroRow["relay"] }): IntroRow
  /** Exclusive claim so two crons don't both text about this intro. False if another claim holds it. */
  leaseIntro(id: string): boolean
  releaseIntro(id: string): void
  findIntro(id: string): IntroRow | null
  listIntros(): IntroRow[]
  findUserById(id: string): UserRow | null
  findUserByPersonId(personId: string): UserRow | null
  /** replace: a row for this phone that belongs to someone else (a stranger record made before
   * the phone was known to be a team member) is dropped for the known identity. */
  adoptUser(input: { phone: string; personId: string; name: string | null; userId?: string; replace?: boolean }): UserRow
  /** The user's name, e.g. given while onboarding from someone's card. */
  renameUser(userId: string, name: string): UserRow | null
  updateUser(
    id: string,
    patch: { name?: string; email?: string; password?: { salt: string; hash: string }; socialsSkipped?: boolean },
  ): UserRow | null
  setHandles(personId: string, handles: Array<{ platform: string; handle: string; followers?: number | null; platformUserId?: string | null }>): void
  listHandles(personId: string): HandleRow[]
  upsertPerson(row: PersonRow): PersonRow
  upsertAccount(input: { userId: string; provider: string; externalId: string }): AccountRow
  /** Marks one connection inactive. Active lists no longer include it. */
  revokeAccount(userId: string, provider: string): AccountRow | null
  listAccounts(userId: string): AccountRow[]
  enqueueJob(input: { kind: JobRow["kind"]; userId: string; runAt: string; payload: unknown }): JobRow
  listDueJobs(now: string): JobRow[]
  completeJob(id: string, at: string): void
  insertToolCall(input: { userId: string; requestId: string | null; tool: string; input: unknown }): ToolCallRow
  /** This user's chats, messages, intros, and the people those intros name. Not the whole network. */
  accountRows(userId: string): {
    chats: ChatRow[]
    messages: MessageRow[]
    requests: RequestRow[]
    intros: IntroRow[]
    people: PersonRow[]
    handles: HandleRow[]
  }
  snapshot(): {
    people: PersonRow[]
    users: UserRow[]
    chats: ChatRow[]
    messages: MessageRow[]
    requests: RequestRow[]
    intros: IntroRow[]
    accounts: AccountRow[]
    jobs: JobRow[]
    toolCalls: ToolCallRow[]
    handles: HandleRow[]
    claimed: string[]
  }
}

/** Same methods as Store. The Postgres store returns promises; the memory store returns values. */
export type LiveStore = {
  [K in keyof Store]: Store[K] extends (...args: infer A) => infer R ? (...args: A) => R | Promise<R> : Store[K]
}

/**
 * Process-local stand-in for Postgres. Row shapes match docs/2-data-model.md.
 * getStore() uses lib/db/postgres-store.ts with STANOS_STORE=postgres (usesPostgres).
 */
export function createMemoryStore(saved?: {
  people?: PersonRow[]
  users?: UserRow[]
  chats?: ChatRow[]
  messages?: MessageRow[]
  requests?: RequestRow[]
  intros?: IntroRow[]
  toolCalls?: ToolCallRow[]
  handles?: HandleRow[]
  accounts?: AccountRow[]
  jobs?: JobRow[]
  claimed?: string[]
}): Store {
  const people: PersonRow[] = [...(saved?.people ?? [])]
  const users: UserRow[] = [...(saved?.users ?? [])]
  const chats: ChatRow[] = [...(saved?.chats ?? [])]
  const messages: MessageRow[] = (saved?.messages ?? []).map((message) => ({
    ...message,
    attachments: message.attachments ?? [],
  }))
  const requests: RequestRow[] = [...(saved?.requests ?? [])]
  const intros: IntroRow[] = [...(saved?.intros ?? [])]
  const toolCalls: ToolCallRow[] = [...(saved?.toolCalls ?? [])]
  const handles: HandleRow[] = [...(saved?.handles ?? [])]
  const accounts: AccountRow[] = [...(saved?.accounts ?? [])]
  const jobs: JobRow[] = (saved?.jobs ?? []).map((job) => ({ ...job, created_at: job.created_at ?? job.run_at }))
  const events = new Set<string>(saved?.claimed ?? [])
  const introLeases = new Map<string, number>()

  return {
    claimEvent(eventId) {
      if (events.has(eventId)) return false
      events.add(eventId)
      return true
    },
    releaseEvent(eventId) {
      events.delete(eventId)
    },
    forgetPhone(phone) {
      let n = 0
      for (let i = users.length - 1; i >= 0; i--) {
        if (users[i].phone !== phone) continue
        const pid = users[i].person_id
        for (let j = handles.length - 1; j >= 0; j--) if (handles[j].person_id === pid) handles.splice(j, 1)
        users.splice(i, 1)
        n++
      }
      return n
    },
    findUserByPhone(phone) {
      return users.find((user) => user.phone === phone) ?? null
    },
    createUser({ phone }) {
      const existing = users.find((user) => user.phone === phone)
      if (existing) {
        const person = people.find((row) => row.id === existing.person_id)
        if (!person) throw new Error(`user ${existing.id} is missing a person`)
        return { user: existing, person }
      }
      const now = new Date().toISOString()
      const person: PersonRow = {
        id: randomUUID(),
        name: null,
        bio: null,
        city: null,
        org: null,
        role: null,
        refreshed_at: null,
      }
      const user: UserRow = {
        id: randomUUID(),
        person_id: person.id,
        phone,
        name: null,
        city: null,
        created_at: now,
      }
      people.push(person)
      users.push(user)
      return { user, person }
    },
    findChatByLinqId(linqChatId) {
      return chats.find((chat) => chat.linq_chat_id === linqChatId) ?? null
    },
    findDmByUser(userId) {
      return chats.find((chat) => chat.kind === "dm" && chat.user_id === userId) ?? null
    },
    createChat({ linqChatId, kind, userId }) {
      if (!userId) throw new Error("chat requires user_id")
      const existing = chats.find((chat) => chat.linq_chat_id === linqChatId)
      if (existing) return existing
      const chat: ChatRow = {
        id: randomUUID(),
        linq_chat_id: linqChatId,
        kind,
        user_id: userId,
        created_at: new Date().toISOString(),
      }
      chats.push(chat)
      return chat
    },
    findMessageByLinqId(linqMessageId) {
      return messages.find((message) => message.linq_message_id === linqMessageId) ?? null
    },
    insertMessage(input) {
      const existing = messages.find((message) => message.linq_message_id === input.linqMessageId)
      if (existing) return existing
      // Matches messages_check: an outbound row has no sender, an inbound row has one.
      if ((input.direction === "out") !== (input.senderId == null)) {
        throw new Error("outbound messages cannot have a sender_id, and inbound messages need one")
      }
      const message: MessageRow = {
        id: randomUUID(),
        chat_id: input.chatId,
        sender_id: input.senderId,
        direction: input.direction,
        body: input.body,
        attachments: input.attachments ?? [],
        intro_id: input.introId ?? null,
        linq_message_id: input.linqMessageId,
        created_at: input.createdAt ?? new Date().toISOString(),
      }
      messages.push(message)
      return message
    },
    deleteMessageByLinqId(linqMessageId) {
      const index = messages.findIndex((message) => message.linq_message_id === linqMessageId)
      if (index >= 0) messages.splice(index, 1)
    },
    clearStanThread(userId) {
      const chatIds = new Set(chats.filter((chat) => chat.user_id === userId).map((chat) => chat.id))
      let cleared = 0
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]
        if (!chatIds.has(message.chat_id) || message.intro_id) continue
        messages.splice(index, 1)
        cleared++
      }
      return cleared
    },
    listMessages(chatId, limit) {
      return messages.filter((message) => message.chat_id === chatId).slice(-limit)
    },
    updateRequest(id, patch) {
      const request = requests.find((row) => row.id === id)
      if (!request) return null
      Object.assign(request, patch)
      return request
    },
    findRequest(id) {
      return requests.find((request) => request.id === id) ?? null
    },
    listOpenRequests(userId) {
      return requests.filter((request) => request.user_id === userId && request.status === "open")
    },
    insertRequest({ userId, text, goal }) {
      const request: RequestRow = {
        id: randomUUID(),
        user_id: userId,
        text,
        goal: goal ?? null,
        status: "open",
        created_at: new Date().toISOString(),
      }
      requests.push(request)
      return request
    },
    listOpenIntros(userId) {
      return intros.filter((intro) => intro.user_id === userId && !CLOSED_INTRO.has(intro.status))
    },
    insertIntro(row) {
      const existing = intros.find((intro) => intro.id === row.id)
      if (existing) return existing
      assertIntro(row, requests, chats, intros, null)
      intros.push(row)
      return row
    },
    updateIntro(id, patch, expected) {
      const intro = intros.find((row) => row.id === id)
      if (!intro) throw new Error(`missing intro ${id}`)
      if (expected && (intro.status !== expected.status || (intro.relay ?? null) !== (expected.relay ?? null))) throw new IntroChanged(id)
      const next = { ...intro, ...patch, id: intro.id }
      assertIntro(next, requests, chats, intros, intro.id)
      Object.assign(intro, next)
      return intro
    },
    leaseIntro(id) {
      const until = introLeases.get(id) ?? 0
      if (until > Date.now()) return false
      introLeases.set(id, Date.now() + 30 * 60_000)
      return true
    },
    releaseIntro(id) {
      introLeases.delete(id)
    },
    findIntro(id) {
      return intros.find((intro) => intro.id === id) ?? null
    },
    listIntros() {
      return intros
    },
    findUserById(id) {
      return users.find((user) => user.id === id) ?? null
    },
    findUserByPersonId(personId) {
      return users.find((user) => user.person_id === personId) ?? null
    },
    renameUser(userId, name) {
      const user = users.find((row) => row.id === userId)
      if (!user) return null
      user.name = name
      const person = people.find((row) => row.id === user.person_id)
      if (person) person.name = name
      return user
    },
    adoptUser(input) {
      if (input.replace) {
        const stale = users.findIndex((user) => user.phone === input.phone && user.person_id !== input.personId)
        if (stale >= 0) users.splice(stale, 1)
      }
      const existing = users.find((user) => user.phone === input.phone || user.person_id === input.personId)
      if (existing) return existing
      if (!people.some((person) => person.id === input.personId)) {
        people.push({
          id: input.personId,
          name: input.name,
          bio: null,
          city: null,
          org: null,
          role: null,
          refreshed_at: null,
        })
      }
      const user: UserRow = {
        id: input.userId ?? randomUUID(),
        person_id: input.personId,
        phone: input.phone,
        name: input.name,
        city: null,
        created_at: new Date().toISOString(),
      }
      users.push(user)
      return user
    },
    updateUser(id, patch) {
      const user = users.find((item) => item.id === id)
      if (!user) return null
      if (patch.name !== undefined) {
        user.name = patch.name
        const person = people.find((item) => item.id === user.person_id)
        if (person) person.name = patch.name
      }
      if (patch.email !== undefined) user.email = patch.email
      if (patch.password) {
        user.password_salt = patch.password.salt
        user.password_hash = patch.password.hash
      }
      if (patch.socialsSkipped) user.socials_skipped = true
      return user
    },
    setHandles(personId, next) {
      for (let i = handles.length - 1; i >= 0; i -= 1) {
        if (handles[i]?.person_id === personId) handles.splice(i, 1)
      }
      for (const handle of next) {
        handles.push({
          person_id: personId,
          platform: handle.platform,
          handle: handle.handle.replace(/^@/, "").toLowerCase(),
          followers: handle.followers ?? null,
          platform_user_id: handle.platformUserId ?? null,
        })
      }
    },
    listHandles(personId) {
      return handles.filter((handle) => handle.person_id === personId)
    },
    upsertPerson(row) {
      const existing = people.find((person) => person.id === row.id)
      if (existing) {
        Object.assign(existing, row)
        return existing
      }
      people.push(row)
      return row
    },
    upsertAccount(input) {
      const existing = accounts.find((account) => account.user_id === input.userId && account.provider === input.provider)
      if (existing) {
        existing.external_id = input.externalId
        existing.status = "active"
        existing.connected_at = new Date().toISOString()
        return existing
      }
      const account: AccountRow = {
        user_id: input.userId,
        provider: input.provider,
        external_id: input.externalId,
        status: "active",
        connected_at: new Date().toISOString(),
      }
      accounts.push(account)
      return account
    },
    revokeAccount(userId, provider) {
      const existing = accounts.find((account) => account.user_id === userId && account.provider === provider && account.status === "active")
      if (!existing) return null
      existing.status = "revoked"
      return existing
    },
    listAccounts(userId) {
      return accounts.filter((account) => account.user_id === userId && account.status === "active")
    },
    enqueueJob(input) {
      const job: JobRow = {
        id: randomUUID(),
        kind: input.kind,
        user_id: input.userId,
        run_at: input.runAt,
        payload: input.payload,
        done_at: null,
        created_at: new Date().toISOString(),
      }
      jobs.push(job)
      return job
    },
    listDueJobs(now) {
      return jobs.filter((job) => job.done_at == null && job.run_at <= now)
    },
    completeJob(id, at) {
      const job = jobs.find((row) => row.id === id)
      if (job) job.done_at = at
    },
    insertToolCall(input) {
      if (input.requestId) {
        const request = requests.find((row) => row.id === input.requestId)
        if (!request || request.user_id !== input.userId) {
          throw new Error("tool call request_id must belong to the user")
        }
      }
      const row: ToolCallRow = {
        id: randomUUID(),
        user_id: input.userId,
        request_id: input.requestId,
        tool: input.tool,
        input: input.input,
        site: null,
        created_at: new Date().toISOString(),
      }
      toolCalls.push(row)
      return row
    },
    accountRows(userId) {
      const mine = chats.filter((chat) => chat.user_id === userId)
      const chatIds = new Set(mine.map((chat) => chat.id))
      const userIntros = intros.filter((intro) => intro.user_id === userId)
      const personIds = new Set<string>()
      for (const intro of userIntros) {
        personIds.add(intro.target_id)
        if (intro.friend_id) personIds.add(intro.friend_id)
      }
      return {
        chats: mine,
        messages: messages.filter((message) => chatIds.has(message.chat_id)),
        requests: requests.filter((request) => request.user_id === userId),
        intros: userIntros,
        people: people.filter((person) => personIds.has(person.id)),
        handles: handles.filter((handle) => personIds.has(handle.person_id)),
      }
    },
    snapshot() {
      return { people, users, chats, messages, requests, intros, accounts, jobs, toolCalls, handles, claimed: [...events] }
    },
  }
}

const globalStore = globalThis as unknown as { __stanosStore?: Store }
// STANOS_DATA_DIR keeps conversations, the cache and network writes on one volume (lib/cache.ts).
const storePath = path.join(process.env.STANOS_DATA_DIR || path.join(process.cwd(), "data"), "store.json")

function shouldPersist(): boolean {
  return process.env.npm_lifecycle_event !== "test" && process.env.STANOS_PERSIST !== "0"
}

function persist(store: Store): Store {
  const save = () => {
    if (!shouldPersist()) return
    mkdirSync(path.dirname(storePath), { recursive: true })
    const temporaryPath = `${storePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(store.snapshot()))
    renameSync(temporaryPath, storePath)
  }
  return new Proxy(store, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== "function" || prop === "snapshot") return value
      return (...args: unknown[]) => {
        const result = (value as (...input: unknown[]) => unknown).apply(target, args)
        if (result && typeof (result as Promise<unknown>).then === "function") {
          return (result as Promise<unknown>).then((resolved) => {
            save()
            return resolved
          })
        }
        save()
        return result
      }
    },
  })
}

export function getStore(): LiveStore {
  // The same switch as the network, the cache and feedback, so one person's data is never split
  // between Postgres and files.
  if (usesPostgres()) return postgresStore()
  // A dev server keeps this object across hot reloads. Rebuild it when a new method is missing.
  if (globalStore.__stanosStore && typeof globalStore.__stanosStore.updateUser === "function" && typeof globalStore.__stanosStore.upsertPerson === "function" && typeof globalStore.__stanosStore.clearStanThread === "function" && typeof globalStore.__stanosStore.accountRows === "function") {
    return globalStore.__stanosStore
  }
  globalStore.__stanosStore = undefined
  if (!globalStore.__stanosStore) {
    let saved: Parameters<typeof createMemoryStore>[0]
    if (shouldPersist() && existsSync(storePath)) {
      saved = JSON.parse(readFileSync(storePath, "utf8"))
    }
    const created = createMemoryStore(saved)
    globalStore.__stanosStore = shouldPersist() ? persist(created) : created
  }
  return globalStore.__stanosStore
}

export function resetStore(): Store {
  globalStore.__stanosStore = createMemoryStore()
  return globalStore.__stanosStore
}
