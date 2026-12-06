import type { AgentModel } from "@/lib/agent/run"
import { scriptedModel } from "@/lib/agent/scripted"
import { TOOL_NAMES } from "@/lib/tools/types"

/** The gateway sends these after a YES. The model must not call them. */
const MODEL_TOOLS = TOOL_NAMES.filter((name) => name !== "send_ask" && name !== "open_intro")

const PLATFORM = { type: "string", enum: ["instagram", "x", "linkedin", "tiktok"] }

const TOOL_PARAMETERS: Record<(typeof MODEL_TOOLS)[number], { description: string; parameters: Record<string, unknown> }> = {
  search_people: {
    description: "Find people who match a niche. Filters are optional.",
    parameters: {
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
  },
  lookup_person: {
    description: "Find a person by name, handle, org, or role.",
    parameters: {
    type: "object",
    properties: {
      name: { type: "string" },
      handle: { type: "string" },
      org: { type: "string" },
      role: { type: "string" },
    },
    },
  },
  my_network: {
    description: "List people the sender already knows, with how: tie.topics (what they talk about, from their texts), tie.label (close friend, work…), tie.sources (gmail, calendar, contacts, ig/x follows), email_domain (guess the company from it, e.g. rockets.com → Houston Rockets), last_email_at / last_met_at, counts. Sorted by most recent contact unless sort is \"strongest\". Returns total too.",
    parameters: {
    type: "object",
    properties: {
      filter: { type: "object", properties: { city: { type: "string" }, platform: PLATFORM } },
      sort: { type: "string", enum: ["recent", "strongest"] },
      about: { type: "string", description: "Only people whose topics of conversation, relationship label (close friend, work, family…), bio, role or company match, e.g. \"hockey\" or \"work\"." },
      limit: { type: "number" },
    },
    },
  },
  find_paths: {
    description: "Rank intro paths to these people. The server stores the proposals.",
    parameters: { type: "object", properties: { target_ids: { type: "array", items: { type: "string" } } }, required: ["target_ids"] },
  },
  load_event: {
    description: "Read a public event page or guest-list screenshots. This can take a minute.",
    parameters: {
    type: "object",
    properties: { url: { type: "string" }, images: { type: "array", items: { type: "string" } } },
    },
  },
  read_logged_in_page: {
    description: "Read a page on a site the sender has connected.",
    parameters: {
    type: "object",
    properties: {
      site: { type: "string" },
      playbook: { type: "string", enum: ["get_mutuals_linkedin", "read_guest_list", "followed_by"] },
    },
    required: ["site", "playbook"],
    },
  },
  get_offerings: {
    description: "List the sender's Stan offerings.",
    parameters: { type: "object", properties: {} },
  },
  record_outcome: {
    description: "Record that the sender already connected or was declined, for a message they sent themselves.",
    parameters: {
    type: "object",
    properties: {
      intro_id: { type: "string" },
      outcome: { type: "string", enum: ["connected", "declined"] },
    },
    required: ["intro_id", "outcome"],
    },
  },
}

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool"
  content: string | null
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
  reasoning_details?: unknown[]
}

type OpenAIToolCall = {
  id: string
  type: "function"
  function: { name: string; arguments: string }
}

const MAX_ROUNDS = 8
const MODEL_TIMEOUT_MS = 15_000

/**
 * The parsed goal as the model sees it. needs_clarification is the parser's guess, and the model
 * reads it as an order to ask "Who are you trying to reach?" again: it decides that itself.
 */
export function goalHint(goal: unknown): unknown {
  if (!goal || typeof goal !== "object" || Array.isArray(goal)) return goal
  const { needs_clarification: _drop, ...rest } = goal as Record<string, unknown>
  void _drop
  return rest
}

function isModelTool(name: string): name is (typeof MODEL_TOOLS)[number] {
  return (MODEL_TOOLS as readonly string[]).includes(name)
}

/**
 * OpenAI-compatible tool calling. `STANOS_MODEL=openai:gpt-4.1-mini` selects it.
 * `OPENAI_BASE_URL` overrides the host for any compatible endpoint.
 */
export function openAIModel(model: string, apiKey: string | undefined, baseUrl = "https://api.openai.com/v1", fetchImpl: typeof fetch = fetch, reasoningEffort?: string): AgentModel {
  return async (input) => {
    if (!apiKey) throw new Error("OPENAI_API_KEY is not set")
    const messages: ChatMessage[] = [
      { role: "system", content: input.goal === undefined ? input.system : `${input.system}\n\nParsed goal: ${JSON.stringify(goalHint(input.goal))}` },
      ...input.messages.map((message) => ({ role: message.role, content: message.content })),
    ]
    const tools = MODEL_TOOLS.map((name) => ({ type: "function", function: { name, description: TOOL_PARAMETERS[name].description, parameters: TOOL_PARAMETERS[name].parameters } }))
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        // A hung provider must not hold the turn (and the Linq webhook) open forever.
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
        body: JSON.stringify({ model, messages, tools, ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}) }),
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
      messages.push({ role: "assistant", content: message.content ?? null, tool_calls: calls, ...(message.reasoning_details ? { reasoning_details: message.reasoning_details } : {}) })
      for (const call of calls) {
        const name = call.function.name
        let args: unknown = {}
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
        } catch {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "arguments were not valid json" }) })
          continue
        }
        if (!isModelTool(name)) {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: `unknown tool ${name}` }) })
          continue
        }
        // A failing tool is the model's to explain or work around, not a silent dead turn.
        let output: unknown
        try {
          output = await input.callTool(name, args as never)
        } catch (error) {
          console.error(`[agent] tool ${name} failed:`, error)
          output = { error: `${name} failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) }
        }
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
  if (provider === "openai" && model) return openAIModel(model, process.env.OPENAI_API_KEY, process.env.OPENAI_BASE_URL, fetch, process.env.STANOS_REASONING_EFFORT?.trim() || undefined)
  throw new Error(`STANOS_MODEL must look like openai:gpt-4.1-mini, got ${spec}`)
}
