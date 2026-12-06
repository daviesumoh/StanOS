import type { AccountPerson, AccountThread } from "@/lib/account/activity"
import { threadStatusLabel, threadTone, type Tone } from "@/lib/account/thread-tone"

export type { Tone }

export const GRAPH_W = 1120
export const GRAPH_H = 1000
export const YOU = "you"

export type GraphRole = "you" | "connector" | "target"

export type GraphStep = { id: string; name: string }

export type GraphNode = {
  id: string
  name: string
  line: string
  x: number
  y: number
  role: GraphRole
  /** The most urgent state among the introductions this person is part of. */
  tone: Tone
  status: string
  take: string
  about: string
  city: string
  platform: string
  handle: string
  audience?: string
  /** You → connector → this person, so the sheet can show how the route runs. */
  route: GraphStep[]
  /** People this connector can introduce you to. */
  reach: { id: string; name: string; tone: Tone }[]
  self?: boolean
}

export type GraphEdge = {
  a: string
  b: string
  /** "ask" is you → the person you'd ask; "route" is that person → who you want to meet. */
  kind: "ask" | "route"
  label: string
  tone: Tone
  /** Every state present on this edge, so a filter keeps an edge that any matching intro runs through. */
  tones: Tone[]
}

export type GraphModel = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  counts: Record<Tone | "all", number>
}

const RANK: Record<Tone, number> = { attention: 0, progress: 1, done: 2, closed: 3 }
const urgent = (a: Tone, b: Tone) => (RANK[a] <= RANK[b] ? a : b)

const CX = GRAPH_W / 2
const CY = GRAPH_H / 2
const R_CONNECTOR = 175
const R_TARGET = 340
const STAGGER = 46

/** Where the two guide rings sit: the connectors, and the middle of the staggered outer band. */
export const RINGS = [R_CONNECTOR, R_TARGET + STAGGER / 2] as const

type Sector = { connector?: string; targets: string[]; weight: number }

/**
 * The map is read outward: you in the middle, the people you would ask on an inner ring, and the people you want to
 * meet on an outer ring, each sitting in the same wedge as the person who reaches them.
 */
export function buildGraph(threads: AccountThread[], people: AccountPerson[], selfName: string): GraphModel {
  const intros = threads.filter((thread) => thread.personId)
  const known = new Map(people.map((person) => [person.id, person]))
  const connectors = new Set(intros.flatMap((thread) => (thread.friendId ? [thread.friendId] : [])))

  const edges = new Map<string, GraphEdge>()
  const touch = (a: string, b: string, kind: GraphEdge["kind"], thread: AccountThread) => {
    const key = `${a}>${b}`
    const tone = threadTone(thread)
    const label = threadStatusLabel(thread)
    const edge = edges.get(key)
    if (!edge) {
      edges.set(key, { a, b, kind, label, tone, tones: [tone] })
      return
    }
    if (RANK[tone] < RANK[edge.tone]) {
      edge.tone = tone
      edge.label = label
    }
    if (!edge.tones.includes(tone)) edge.tones.push(tone)
  }
  for (const thread of intros) {
    const target = thread.personId as string
    if (thread.friendId) {
      touch(YOU, thread.friendId, "ask", thread)
      touch(thread.friendId, target, "route", thread)
    } else touch(YOU, target, "ask", thread)
  }

  // Wedges: one per connector (with the targets only they reach), one per person you'd ask directly.
  const placed = new Set<string>()
  const sectors: Sector[] = []
  for (const connector of connectors) {
    const targets: string[] = []
    for (const thread of intros) {
      const target = thread.personId as string
      if (thread.friendId !== connector || connectors.has(target) || placed.has(target) || targets.includes(target)) continue
      targets.push(target)
    }
    targets.forEach((id) => placed.add(id))
    sectors.push({ connector, targets, weight: Math.max(1, targets.length) + 0.5 })
  }
  for (const thread of intros) {
    const target = thread.personId as string
    if (connectors.has(target) || placed.has(target)) continue
    placed.add(target)
    sectors.push({ targets: [target], weight: 1 })
  }

  // Alternate big and small wedges so crowded ones aren't neighbours.
  const bySize = [...sectors].sort((a, b) => b.weight - a.weight)
  const ordered: Sector[] = []
  while (bySize.length) {
    const big = bySize.shift()
    if (big) ordered.push(big)
    const small = bySize.pop()
    if (small) ordered.push(small)
  }

  const position = new Map<string, { x: number; y: number }>()
  const total = ordered.reduce((sum, sector) => sum + sector.weight, 0) || 1
  const at = (angle: number, radius: number) => ({ x: CX + Math.cos(angle) * radius, y: CY + Math.sin(angle) * radius })
  let cursor = -Math.PI / 2
  let outer = 0
  for (const sector of ordered) {
    const span = (sector.weight / total) * Math.PI * 2
    const center = cursor + span / 2
    cursor += span
    if (sector.connector) position.set(sector.connector, at(center, R_CONNECTOR))
    const step = (span * 0.92) / Math.max(sector.targets.length, 1)
    sector.targets.forEach((id, index) => {
      const angle = center + (index - (sector.targets.length - 1) / 2) * step
      position.set(id, at(angle, R_TARGET + (outer++ % 2 ? STAGGER : 0)))
    })
  }

  const info = (id: string) => known.get(id)
  const threadsOf = (id: string) => intros.filter((thread) => thread.personId === id)
  const selfRoute: GraphStep = { id: YOU, name: selfName || "You" }

  const nodes: GraphNode[] = [{
    id: YOU, name: selfName || "You", line: "You", x: CX, y: CY, role: "you", tone: "progress", status: "", take: "", about: "Your introduction map",
    city: "", platform: "", handle: "", route: [], reach: [], self: true,
  }]
  for (const [id, point] of position) {
    const person = info(id)
    if (!person) continue
    const asTarget = threadsOf(id)
    const lead = [...asTarget].sort((a, b) => RANK[threadTone(a)] - RANK[threadTone(b)])[0]
    const through = intros.filter((thread) => thread.friendId === id)
    const isConnector = connectors.has(id)
    const tones = [...asTarget, ...through].map(threadTone)
    const tone = tones.reduce<Tone>(urgent, "closed")
    const friend = lead?.friendId ? info(lead.friendId) : undefined
    const route: GraphStep[] = [selfRoute]
    if (friend && lead?.friendId) route.push({ id: lead.friendId, name: friend.name })
    route.push({ id, name: person.name })
    const reach = through.flatMap((thread) => {
      const target = info(thread.personId as string)
      return target ? [{ id: target.id, name: target.name, tone: threadTone(thread) }] : []
    })
    nodes.push({
      id,
      name: person.name,
      line: person.line,
      x: point.x,
      y: point.y,
      role: isConnector ? "connector" : "target",
      tone,
      status: lead ? threadStatusLabel(lead) : through.length ? `Can introduce you to ${through.length === 1 ? "1 person" : `${through.length} people`}` : "",
      take: lead?.path || person.tie,
      about: person.line,
      city: person.city,
      platform: person.platform,
      handle: person.handle,
      audience: person.audience,
      route: isConnector && !lead ? [selfRoute, { id, name: person.name }] : route,
      reach,
    })
  }

  const counts: GraphModel["counts"] = { all: intros.length, attention: 0, progress: 0, done: 0, closed: 0 }
  for (const thread of intros) counts[threadTone(thread)] += 1
  const present = new Set(nodes.map((node) => node.id))
  return { nodes, edges: [...edges.values()].filter((edge) => present.has(edge.a) && present.has(edge.b)), counts }
}
