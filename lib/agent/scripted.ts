import type { AgentModel } from "@/lib/agent/run"
import type { Person } from "@/lib/tools/types"

const CITIES = ["New York", "Los Angeles", "Toronto", "Chicago", "Vancouver", "Austin", "London", "Seattle", "Miami"]

const STOP = new Set([
  "a", "an", "the", "with", "for", "to", "and", "of", "in", "on", "i", "me", "my",
  "someone", "know", "should", "intro", "introduce", "collab", "collaborate",
  "want", "looking", "get", "please", "can", "you", "from",
])

function filtersFrom(text: string): { city?: string; followers_min?: number; followers_max?: number } {
  const city = CITIES.find((name) => text.toLowerCase().includes(name.toLowerCase()))
  const thousands = [...text.matchAll(/(\d+(?:\.\d+)?)\s*k/gi)].map((match) => Math.round(Number(match[1]) * 1000))
  if (thousands.length >= 2) {
    return { city, followers_min: Math.min(...thousands), followers_max: Math.max(...thousands) }
  }
  if (thousands.length === 1) return { city, followers_min: thousands[0] }
  return { city }
}

function queryFrom(text: string, city?: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !STOP.has(word) && word !== city?.toLowerCase() && !/^\d+k?$/.test(word) && word !== "followers" && word !== "follower")
  return words.slice(0, 6).join(" ") || "creator"
}

function handleFor(person: Person | undefined): string | null {
  return person?.handles.find((item) => item.platform === "instagram")?.handle ?? person?.handles[0]?.handle ?? null
}

/** Calls the agreed tools and drafts from their results. Swap this for an LLM that uses the same callTool. */
export const scriptedModel: AgentModel = async ({ messages, callTool }) => {
  const latest = [...messages].reverse().find((message) => message.role === "user")?.content ?? ""
  const filters = filtersFrom(latest)
  const found = callTool("search_people", { query: queryFrom(latest, filters.city), filters })
  if (found.people.length === 0) return "I couldn't find anyone for that yet."

  const paths = callTool("find_paths", { target_ids: found.people.slice(0, 5).map((person) => person.id) })
  const top = paths.intros[0]
  const target = found.people.find((person) => person.id === top?.target_id) ?? found.people[0]
  const handle = handleFor(target)
  if (!top || !target || !handle) {
    return handle ? `I found @${handle}, and nobody in your network is connected to them yet.` : "I couldn't find anyone for that yet."
  }

  const network = callTool("my_network", {})
  const friend = network.people.find((person) => person.id === top.friend_id)
  const friendName = friend?.name ?? "A friend"
  return `${friendName} knows @${handle}. ${top.reason} Ask ${friendName}?`
}
