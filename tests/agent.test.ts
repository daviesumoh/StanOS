import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { runAgent } from "@/lib/agent/run"
import { createMemoryStore } from "@/lib/db/memory"

describe("agent loop", () => {
  it("swaps the model without changing tool logging", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550100" })
    const chat = store.createChat({ linqChatId: "chat-1", kind: "dm", userId: user.id })
    store.insertMessage({
      chatId: chat.id,
      senderId: user.person_id,
      direction: "in",
      body: "hello",
      linqMessageId: "in-1",
    })
    store.insertRequest({ userId: user.id, text: "hello" })

    const reply = await runAgent({
      store,
      userId: user.id,
      chatId: chat.id,
      model: async ({ callTool, messages }) => {
        callTool("get_offerings", {})
        return `model saw ${messages.length} messages`
      },
    })

    assert.equal(reply.reply, "model saw 1 messages")
    assert.equal(store.snapshot().toolCalls[0]?.tool, "get_offerings")
    assert.equal(store.snapshot().toolCalls[0]?.user_id, user.id)
    assert.equal(JSON.stringify(store.snapshot().toolCalls[0]?.input).includes(user.id), false)
  })
})
