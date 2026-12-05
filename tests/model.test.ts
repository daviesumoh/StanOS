import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"
import { modelFromEnv, openAIModel } from "@/lib/agent/model"
import { runAgent } from "@/lib/agent/run"
import { scriptedModel } from "@/lib/agent/scripted"
import type { ToolOutput } from "@/lib/tools/types"
import { createMemoryStore } from "@/lib/db/memory"

const saved = { model: process.env.STANOS_MODEL, key: process.env.OPENAI_API_KEY }

afterEach(() => {
  if (saved.model === undefined) delete process.env.STANOS_MODEL
  else process.env.STANOS_MODEL = saved.model
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY
  else process.env.OPENAI_API_KEY = saved.key
})

describe("swappable model", { concurrency: 1 }, () => {
  it("stays on the scripted model when STANOS_MODEL is unset", () => {
    delete process.env.STANOS_MODEL
    assert.equal(modelFromEnv(), scriptedModel)
  })

  it("calls a tool, then returns the model's text", async () => {
    const calls: string[] = []
    const fetchImpl: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string | null }> }
      assert.equal(body.tools.some((tool) => tool.function.name === "send_ask"), false)
      const toolMessage = body.messages.find((message) => message.role === "tool")
      if (!toolMessage) {
        return Response.json({
          choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "search_people", arguments: JSON.stringify({ query: "makeup" }) } }] } }],
        })
      }
      assert.match(toolMessage.content ?? "", /Jess/)
      return Response.json({ choices: [{ message: { content: "Ask Priya?" } }] })
    }
    const model = openAIModel("gpt-test", "test-key", "https://example.test/v1", fetchImpl)
    const text = await model({
      system: "rules",
      messages: [{ role: "user", content: "makeup" }],
      goal: { kind: "collab" },
      async callTool(name) {
        calls.push(name)
        return { people: [{ id: "jess", name: "Jess", bio: null, city: null, org: null, role: null, handles: [], is_user: true }] } as unknown as ToolOutput[typeof name]
      },
    })
    assert.deepEqual(calls, ["search_people"])
    assert.equal(text, "Ask Priya?")
  })

  it("runAgent uses the env model and still logs the tool call", async () => {
    process.env.STANOS_MODEL = "openai:gpt-test"
    process.env.OPENAI_API_KEY = "test-key"
    let round = 0
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      round += 1
      if (round === 1) {
        return Response.json({
          choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_offerings", arguments: "{}" } }] } }],
        })
      }
      return Response.json({ choices: [{ message: { content: "No one yet." } }] })
    }) as typeof fetch
    try {
      const store = createMemoryStore()
      const { user } = store.createUser({ phone: "+14165550100" })
      const chat = store.createChat({ linqChatId: "chat-1", kind: "dm", userId: user.id })
      store.insertMessage({ chatId: chat.id, senderId: user.person_id, direction: "in", body: "hi", linqMessageId: "in-1" })
      const result = await runAgent({ store, userId: user.id, chatId: chat.id })
      assert.equal(result.reply, "No one yet.")
      assert.equal(store.snapshot().toolCalls[0]?.tool, "get_offerings")
      assert.equal(store.snapshot().toolCalls[0]?.user_id, user.id)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
