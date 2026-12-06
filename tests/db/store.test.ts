// The Postgres store behind getStore() (issue #2). Needs the migrations applied and DATABASE_URL set.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import postgres from "postgres"
import { OpenAskConflict } from "@/lib/db/memory"
import { createPostgresStore } from "@/lib/db/postgres-store"

const url = process.env.DATABASE_URL
if (!url) throw new Error("DATABASE_URL is not set")

const sql = postgres(url, { prepare: false, max: 2, connect_timeout: 10 })
after(() => sql.end({ timeout: 5 }))

async function withStore(run: (store: ReturnType<typeof createPostgresStore>, tx: postgres.TransactionSql) => Promise<void>) {
  try {
    await sql.begin(async (tx) => {
      await run(createPostgresStore(tx), tx)
      throw new Error("rollback")
    })
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "rollback") throw error
  }
}

async function person(tx: postgres.TransactionSql, name: string) {
  const id = crypto.randomUUID()
  await tx`insert into people (id, name) values (${id}, ${name})`
  return id
}

describe("postgres store", () => {
  test("users, chats, messages, and a claimed delivery follow the schema", async () => {
    await withStore(async (store) => {
      const phone = "+19995550123"
      const first = await store.createUser({ phone })
      const again = await store.createUser({ phone })
      assert.equal(again.user.id, first.user.id)
      await assert.rejects(async () => { await store.createChat({ linqChatId: "chat-1", kind: "dm", userId: "" }) }, /user_id/)
      const chat = await store.createChat({ linqChatId: "chat-1", kind: "dm", userId: first.user.id })
      assert.equal((await store.findDmByUser(first.user.id))?.id, chat.id)
      await assert.rejects(
        async () => { await store.insertMessage({ chatId: chat.id, senderId: first.person.id, direction: "out", body: "no", linqMessageId: "m-out" }) },
        /sender_id/,
      )
      const inbound = await store.insertMessage({
        chatId: chat.id, senderId: first.person.id, direction: "in", body: "hi", linqMessageId: "m-in",
      })
      assert.equal((await store.listMessages(chat.id, 10)).at(-1)?.id, inbound.id)
      assert.equal(await store.claimEvent("delivery-test"), true)
      assert.equal(await store.claimEvent("delivery-test"), false)
      await store.releaseEvent("delivery-test")
      assert.equal(await store.claimEvent("delivery-test"), true)
    })
  })

  test("a second open ask is a unique violation, and a waiting_target ask is not", async () => {
    await withStore(async (store, tx) => {
      const { user, person: owner } = await store.createUser({ phone: "luke@example.com" })
      const friendId = await person(tx, "Priya")
      const targetId = await person(tx, "Jess")
      const request = await store.insertRequest({ userId: user.id, text: "meet jess" })
      const base = {
        user_id: user.id, request_id: request.id, friend_id: friendId, target_id: targetId,
        score: 1, reason: "you met", channel: null, user_yes_at: null, friend_asked_at: null,
        friend_answer: null, target_asked_at: null, target_answer: null, chat_id: null, draft: "ask",
      }
      await store.insertIntro({ ...base, id: crypto.randomUUID(), status: "asking_friend" })
      await assert.rejects(
        async () => { await store.insertIntro({ ...base, id: crypto.randomUUID(), status: "asking_friend" }) },
        (error: unknown) => error instanceof OpenAskConflict,
      )
      const waiting = await store.insertIntro({ ...base, id: crypto.randomUUID(), status: "waiting_target", friend_answer: "yes" })
      assert.equal(waiting.status, "waiting_target")
      assert.equal(owner.id, user.person_id)
    })
  })

  test("an intro and a tool call must belong to the same user", async () => {
    await withStore(async (store, tx) => {
      const owner = await store.createUser({ phone: "+19995550124" })
      const other = await store.createUser({ phone: "x:123456" })
      const request = await store.insertRequest({ userId: owner.user.id, text: "hi" })
      const targetId = await person(tx, "Sam")
      await assert.rejects(
        async () => {
          await store.insertIntro({
            id: crypto.randomUUID(), user_id: other.user.id, request_id: request.id, friend_id: null, target_id: targetId,
            score: 1, reason: "x", status: "proposed", channel: null, user_yes_at: null, friend_asked_at: null,
            friend_answer: null, target_asked_at: null, target_answer: null, chat_id: null, draft: null,
          })
        },
        /request_id/,
      )
      await assert.rejects(
        async () => { await store.insertToolCall({ userId: other.user.id, requestId: request.id, tool: "find_paths", input: {} }) },
        /request_id/,
      )
    })
  })

  test("a job queued on one connection is taken by only one cron", async () => {
    const a = postgres(url, { prepare: false, max: 1, connect_timeout: 10 })
    const b = postgres(url, { prepare: false, max: 1, connect_timeout: 10 })
    const storeA = createPostgresStore(a)
    let userId = ""
    let personId = ""
    try {
      const created = await storeA.createUser({ phone: `web:${crypto.randomUUID().replaceAll("-", "")}` }) // 32 hex, as lib/cards/web.ts makes
      userId = created.user.id
      personId = created.person.id
      const job = await storeA.enqueueJob({
        kind: "reminder", userId, runAt: new Date(Date.now() - 1000).toISOString(), payload: { body: "ping" },
      })
      const [first, second] = await Promise.all([
        storeA.listDueJobs(new Date().toISOString()),
        createPostgresStore(b).listDueJobs(new Date().toISOString()),
      ])
      const taken = [...first, ...second].filter((row) => row.id === job.id)
      assert.equal(taken.length, 1)
      await storeA.completeJob(job.id, new Date().toISOString())
      assert.equal((await storeA.listDueJobs(new Date().toISOString())).some((row) => row.id === job.id), false)
    } finally {
      if (userId) await a`delete from users where id = ${userId}`
      if (personId) await a`delete from people where id = ${personId}`
      await a.end({ timeout: 5 })
      await b.end({ timeout: 5 })
    }
  })
})
