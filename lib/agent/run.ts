import { callStub } from "@/lib/tools/stubs"
import type { Store } from "@/lib/db/memory"
import { saveProposed } from "@/lib/intros/flow"
import { TOOL_NAMES, type ToolInput, type ToolName, type ToolOutput } from "@/lib/tools/types"
import { scriptedModel } from "@/lib/agent/scripted"

export type ThreadMessage = {
  role: "user" | "assistant"
  content: string
}

/**
 * Luke owns the real system prompt (issue #3). This one only tells the model
 * to use tools and to quote the reason find_paths returns.
 */
export const SYSTEM_PROMPT = `You are StanOS. The user texted you. Use the tools to find a person and a friend who can introduce them.
Call search_people or lookup_person, then find_paths. Reply with one path: who the friend is, the target's handle, and the reason from find_paths verbatim. End with "Ask {friend}?"
Do not invent people. Do not call send_ask or open_intro. The server sends the reply.`

export type AgentModel = (input: {
  system: string
  messages: ThreadMessage[]
  callTool: <K extends ToolName>(name: K, input: ToolInput[K]) => ToolOutput[K]
}) => Promise<string>

export async function runAgent(input: {
  store: Store
  userId: string
  chatId: string
  model?: AgentModel
}): Promise<{ reply: string; introId: string | null }> {
  const messages = input.store.listMessages(input.chatId, 20).map((message) => ({
    role: message.direction === "in" ? ("user" as const) : ("assistant" as const),
    content: message.body,
  }))
  const openRequests = input.store.listOpenRequests(input.userId)
  const openIntros = input.store.listOpenIntros(input.userId)
  const requestId = openRequests[0]?.id ?? null
  const system = [
    SYSTEM_PROMPT,
    `Open requests: ${JSON.stringify(openRequests.map((request) => ({ id: request.id, text: request.text })))}`,
    `Open intros: ${JSON.stringify(openIntros.map((intro) => ({ id: intro.id, status: intro.status, reason: intro.reason })))}`,
  ].join("\n")

  const model = input.model ?? scriptedModel
  let introId: string | null = null
  let deferred = false
  const text = await model({
    system,
    messages,
    callTool(name, toolInput) {
      if (!TOOL_NAMES.includes(name)) throw new Error(`unknown tool ${name}`)
      input.store.insertToolCall({
        userId: input.userId,
        requestId,
        tool: name,
        input: toolInput,
      })
      const output = callStub(name, { userId: input.userId }, toolInput)
      if (name === "find_paths") {
        const paths = output as ToolOutput["find_paths"]
        introId = saveProposed(input.store, input.userId, requestId, paths.intros)?.id ?? introId
      }
      if (name === "load_event") {
        const event = output as ToolOutput["load_event"]
        deferred = true
        input.store.enqueueJob({
          kind: "slow_tool",
          userId: input.userId,
          runAt: new Date().toISOString(),
          payload: { summary: `${event.title} has ${event.attendee_ids.length} people on the list.` },
        })
      }
      return output
    },
  })
  if (deferred) return { reply: "On it.", introId }
  const reply = text.trim()
  if (!reply) throw new Error("agent returned an empty reply")
  return { reply, introId }
}
