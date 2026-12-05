import type { AgentModel } from "@/lib/agent/run"
import { proposal } from "@/lib/ranking/drafts.ts"
import { parseRules } from "@/lib/ranking/parse-request.ts"
import type { Person } from "@/lib/tools/types"

function handleFor(person: Person | undefined): string | null {
  return person?.handles.find((item) => item.platform === "instagram")?.handle ?? person?.handles[0]?.handle ?? null
}

/**
 * Deterministic stand-in for the LLM: parses the request with Luke's parser, calls the agreed
 * tools, and replies with Luke's proposal draft. Swap for an LLM that uses the same callTool.
 */
export const scriptedModel: AgentModel = async ({ messages, callTool }) => {
  const latest = [...messages].reverse().find((message) => message.role === "user")?.content ?? ""
  const goal = parseRules(latest)
  if (goal.needs_clarification && goal.kind !== "event") return goal.needs_clarification

  const named = goal.named?.[0]
  const found = named
    ? await callTool("lookup_person", { handle: named.handle, name: named.name, org: named.org, role: named.role })
    : await callTool("search_people", {
        query: [...(goal.criteria?.niche ?? [])].join(" ") || "creator",
        filters: {
          city: goal.criteria?.city,
          followers_min: goal.criteria?.min_followers,
          followers_max: goal.criteria?.max_followers,
        },
      })
  if (found.people.length === 0) return "I couldn't find anyone for that yet."

  const paths = await callTool("find_paths", { target_ids: found.people.slice(0, 5).map((person) => person.id) })
  const top = paths.intros[0]
  const target = found.people.find((person) => person.id === top?.target_id) ?? found.people[0]
  const handle = handleFor(target)
  if (!top || !target) {
    return handle ? `I found @${handle}, and nobody in your network is connected to them yet.` : "I couldn't find anyone for that yet."
  }

  const network = await callTool("my_network", {})
  const friend = top.friend_id ? network.people.find((person) => person.id === top.friend_id) : undefined
  return proposal({
    user: "you",
    friend: friend?.name ?? undefined,
    target: handle ? `@${handle}` : (target.name ?? "them"),
    reason: top.reason,
    purpose: goal.kind === "collab" ? "a collab" : "connecting",
    alternatives: paths.intros.length - 1,
  })
}
