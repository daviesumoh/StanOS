import type { AgentModel } from "@/lib/agent/run"
import { purposeOf } from "@/lib/intros/wording"
import { proposal } from "@/lib/ranking/drafts.ts"
import { parseRules, type Goal } from "@/lib/ranking/parse-request.ts"
import type { Person } from "@/lib/tools/types"

function handleFor(person: Person | undefined): string | null {
  return person?.handles.find((item) => item.platform === "instagram")?.handle ?? person?.handles[0]?.handle ?? null
}

/**
 * Deterministic stand-in for the LLM: works from the open request's goal (merged across the
 * user's texts), calls the agreed tools, and replies with Luke's proposal draft. Swap for an
 * LLM that uses the same callTool.
 */
export const scriptedModel: AgentModel = async ({ messages, callTool, goal: stored }) => {
  const latest = [...messages].reverse().find((message) => message.role === "user")?.content ?? ""
  const goal = (stored as Partial<Goal> | undefined) ?? parseRules(latest)

  // Events: read the guest list (a slow tool; the loop replies "On it." and texts back).
  if (goal.kind === "event") {
    if (!goal.event_url) return "Send me the event link, or a screenshot of the guest list."
    await callTool("load_event", { url: goal.event_url })
    return "On it."
  }
  if (goal.needs_clarification) return goal.needs_clarification

  const c = goal.criteria ?? {}
  const named = goal.named?.[0]
  let people: Person[]
  if (named) {
    people = (await callTool("lookup_person", { handle: named.handle, name: named.name, org: named.org, role: named.role })).people
  } else {
    // One search per niche, merged: "makeup and skincare" means either, not both.
    const niches = c.niche?.length ? c.niche : ["creator"]
    const seen = new Map<string, Person>()
    for (const niche of niches) {
      const found = await callTool("search_people", {
        query: niche,
        filters: { city: c.city, followers_min: c.min_followers, followers_max: c.max_followers, platform: c.platform },
      })
      for (const person of found.people) if (!seen.has(person.id)) seen.set(person.id, person)
    }
    people = [...seen.values()]
  }
  if (people.length === 0) return "I couldn't find anyone for that yet."

  const paths = await callTool("find_paths", { target_ids: people.slice(0, 5).map((person) => person.id) })
  const top = paths.intros[0]
  const target = people.find((person) => person.id === top?.target_id) ?? people[0]
  const handle = handleFor(target)
  if (!top || !target) {
    if (paths.scraping?.length) return `Checking who ${handle ? `@${handle}` : "they"} follow${handle ? "s" : ""} on Instagram. I'll text you as soon as I find a way in.`
    return handle ? `I found @${handle}, and nobody in your network is connected to them yet.` : "I couldn't find anyone for that yet."
  }

  const network = await callTool("my_network", {})
  const friend = top.friend_id ? network.people.find((person) => person.id === top.friend_id) : undefined
  return proposal({
    user: "you",
    friend: friend?.name ?? undefined,
    target: handle ? `@${handle}` : (target.name ?? "them"),
    reason: top.reason,
    purpose: purposeOf(goal),
    alternatives: paths.intros.length - 1,
  })
}
