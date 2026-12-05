import type { AgentModel } from "@/lib/agent/run"
import { scriptedModel } from "@/lib/agent/scripted"
import { TOOL_NAMES, type ToolName } from "@/lib/tools/types"

/** The gateway sends these after a YES. The model must not call them. */
const MODEL_TOOLS = TOOL_NAMES.filter((name) => name !== "send_ask" && name !== "open_intro")

const PLATFORM = { type: "string", enum: ["instagram", "x", "linkedin", "tiktok"] }

const TOOL_PARAMETERS: Record<(typeof MODEL_TOOLS)[number], Record<string, unknown>> = {
  search_people: {
    type: "object",
    properties: {
      query: { type: "string" },
      filters: {
        type: "object",
        properties: {
          city: { type: "string" },
          followers_min: { type: "number" },
          followers_max: { type: "number" },
          posted_within_days: { type: "number" },
          platform: PLATFORM,
        },
      },
    },
    required: ["query"],
  },
  lookup_person: {
    type: "object",
    properties: {
      name: { type: "string" },
      handle: { type: "string" },
      org: { type: "string" },
      role: { type: "string" },
    },
  },
  my_network: {
    type: "object",
    properties: {
      filter: { type: "object", properties: { city: { type: "string" }, platform: PLATFORM } },
    },
  },
  find_paths: { type: "object", properties: { target_ids: { type: "array", items: { type: "string" } } }, required: ["target_ids"] },
  load_event: {
    type: "object",
    properties: { url: { type: "string" }, images: { type: "array", items: { type: "string" } } },
  },
  read_logged_in_page: {
    type: "object",
    properties: {
      site: { type: "string" },
      playbook: { type: "string", enum: ["get_mutuals_linkedin", "read_guest_list", "followed_by"] },
    },
    required: ["site", "playbook"],
  },
  get_offerings: { type: "object", properties: {} },
  record_outcome: {
    type: "object",
    properties: {
      intro_id: { type: "string" },
      outcome: { type: "string", enum: ["connected", "declined"] },
    },
    required: ["intro_id", "outcome"],
  },
}

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool"
  content: string | null
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
}

type OpenAIToolCall = {
  id: string
  type: "function"
  function: { name: string; arguments: string }
}

const MAX_ROUNDS = 8

/**
 * OpenAI-compatible tool calling. `STANOS_MODEL=openai:gpt-4.1-mini` selects it.
 * `OPENAI_BASE_URL` overrides the host for any compatible endpoint.
 */
export function openAIModel(model: string, apiKey: string | undefined, baseUrl = "https://api.openai.com/v1", fetchImpl: typeof fetch = fetch): AgentModel {
  return async (input) => {
    if (!apiKey) throw new Error("OPENAI_API_KEY is not set")
    const messages: ChatMessage[] = [
      { role: "system", content: input.goal === undefined ? input.system : `${input.system}\n\nParsed goal: ${JSON.stringify(input.goal)}` },
      ...input.messages.map((message) => ({ role: message.role, content: message.content })),
    ]
    const tools = MODEL_TOOLS.map((name) => ({ type: "function", function: { name, description: name, parameters: TOOL_PARAMETERS[name] } }))
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, tools }),
      })
      if (!response.ok) {
        const detail = await response.text()
        throw new Error(`model request failed (${response.status}): ${detail.slice(0, 300)}`)
      }
      const json = (await response.json()) as { choices?: Array<{ message?: ChatMessage }> }
      const message = json.choices?.[0]?.message
      if (!message) throw new Error("model returned no message")
      const calls = message.tool_calls ?? []
      if (calls.length === 0) return message.content?.trim() ?? ""
      messages.push({ role: "assistant", content: message.content ?? null, tool_calls: calls })
      for (const call of calls) {
        const name = call.function.name
        let args: unknown = {}
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
        } catch {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "arguments were not valid json" }) })
          continue
        }
        if (!MODEL_TOOLS.includes(name as ToolName)) {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: `unknown tool ${name}` }) })
          continue
        }
        const output = await input.callTool(name as ToolName, args as never)
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output) })
      }
    }
    throw new Error("model kept calling tools without a reply")
  }
}

/** Scripted model unless STANOS_MODEL is set. Tests and the demo leave it unset. */
export function modelFromEnv(): AgentModel {
  const spec = process.env.STANOS_MODEL?.trim()
  if (!spec) return scriptedModel
  const [provider, model] = spec.split(":")
  if (provider === "openai" && model) return openAIModel(model, process.env.OPENAI_API_KEY, process.env.OPENAI_BASE_URL)
  throw new Error(`STANOS_MODEL must look like openai:gpt-4.1-mini, got ${spec}`)
}
