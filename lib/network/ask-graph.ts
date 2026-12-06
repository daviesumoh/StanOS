export type AskPerson = {
  id: string
  name: string
  line: string
  city: string
  about: string
  take: string
  status: string
  tone: string
  self?: boolean
  route: { id: string; name: string }[]
}

export type AskMatch = {
  id: string
  name: string
  reply: string
  /** Follow, because the person who connects you is not on the graph yet. */
  follow: boolean
}

const STOP = new Set(["someone", "somebody", "people", "person", "with", "that", "this", "need", "want", "like", "your", "from", "they", "them", "know", "already", "might", "could", "would", "should", "have", "into", "about", "there", "host"])

const TOPICS: { ask: RegExp; person: RegExp; weight: number }[] = [
  { ask: /\b(host|event|events|venue|conference|night)\b/, person: /\b(event|host|producer|luma|conference|night)\b/, weight: 14 },
  { ask: /\b(invest|investor|funding|venture|capital)\b/, person: /\b(invest|venture|capital|fund)\b/, weight: 14 },
  { ask: /\b(design|designer)\b/, person: /\bdesign/, weight: 12 },
  { ask: /\b(film|filmmaker|editor|video)\b/, person: /\b(film|edit)/, weight: 12 },
  { ask: /\b(podcast)\b/, person: /\bpodcast/, weight: 12 },
  { ask: /\b(newsletter|writer)\b/, person: /\b(newsletter|writer)/, weight: 10 },
  { ask: /\b(engineer|developer)\b/, person: /\b(engineer|developer)/, weight: 10 },
]

function corpus(person: AskPerson) {
  return `${person.name} ${person.line} ${person.city} ${person.about} ${person.take} ${person.status}`.toLowerCase()
}

function connector(person: AskPerson) {
  return person.route.find((step) => step.id !== "you" && step.id !== person.id)
}

function nameScore(text: string, name: string) {
  const lower = name.toLowerCase()
  if (text.includes(lower)) return 100 + lower.length
  let score = 0
  for (const part of lower.split(/\s+/)) {
    if (part.length < 3) continue
    if (new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)) score += 40
  }
  return score
}

function replyFor(person: AskPerson): AskMatch {
  const via = connector(person)
  const line = person.line ? `${person.line}. ` : ""
  if (via) {
    return {
      id: person.id,
      name: person.name,
      follow: false,
      reply: `${person.name} — ${line}${via.name} can introduce you. I pulled them up on the graph.`,
    }
  }
  const first = person.name.split(/\s+/)[0]
  return {
    id: person.id,
    name: person.name,
    follow: true,
    reply: `Follow ${first}. ${line}Someone you know may already know them — StanOS doesn't have that person yet.`,
  }
}

/** Pick the person an ask is about, and whether the next step is a follow rather than a known intro. */
export function matchNetworkAsk(text: string, people: AskPerson[]): AskMatch | null {
  const asked = text.trim().toLowerCase()
  if (!asked) return null
  const pool = people.filter((person) => !person.self && person.id !== "you")
  if (!pool.length) return null
  const askedFollow = /\bfollow\b/.test(asked)
  const words = asked.split(/[^a-z0-9@]+/).filter((word) => word.length >= 4 && !STOP.has(word))

  const ranked = pool.map((person) => {
    const haystack = corpus(person)
    let score = nameScore(asked, person.name)
    const named = score
    for (const topic of TOPICS) {
      if (topic.ask.test(asked) && topic.person.test(haystack)) score += topic.weight
    }
    for (const word of words) if (haystack.includes(word)) score += 2
    if (connector(person)) score += 4
    if (person.tone === "attention") score += 3
    else if (person.tone === "progress") score += 1
    else if (person.tone === "closed") score -= 4
    return { person, score, named }
  })

  const named = ranked.filter((row) => row.named >= 40).sort((a, b) => b.named - a.named || b.score - a.score || a.person.name.localeCompare(b.person.name))
  if (named[0]) return replyFor(named[0].person)

  if (askedFollow) {
    const unknown = pool.filter((person) => !connector(person))
    const pick = [...(unknown.length ? unknown : pool)].sort((a, b) => {
      const friend = (person: AskPerson) => (/friend|contact/i.test(person.line) ? 1 : 0)
      return friend(b) - friend(a) || a.name.localeCompare(b.name)
    })[0]
    return pick ? replyFor(pick) : null
  }

  const best = [...ranked].sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name))[0]
  if (!best || best.score < 6) return null
  return replyFor(best.person)
}
