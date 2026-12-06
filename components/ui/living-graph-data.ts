import type { AccountPerson, AccountThread } from "@/lib/account/activity"
import { buildGraph, type GraphModel, type GraphNode, type GraphStep } from "@/components/ui/graph-data"
import { STAN_CONNECTORS, STAN_GROUPS, STAN_NAMES, STAN_PEOPLE } from "@/lib/network/stan-people"

export type LivingNode = {
  id: string
  name: string
  cluster: number
  /** Larger nodes read as hubs. 1 is a typical person. */
  weight: number
  /** Headline, when this node is a real person rather than a platform group. */
  line?: string
  /** The mutual who can make the introduction, when one is on the graph. */
  via?: GraphStep
}

export type LivingLink = { a: string; b: string }

export type LivingGroup = { id: number; label: string }

export type LivingModel = {
  nodes: LivingNode[]
  links: LivingLink[]
  groups: LivingGroup[]
}

const DEMO_GROUPS: LivingGroup[] = [...STAN_GROUPS, { id: 6, label: "Mutuals" }]

function rng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A dense sample network, so a person with nothing connected still lands on a living graph. */
export function demoGraph(): LivingModel {
  const random = rng(0x5a05)
  const nodes: LivingNode[] = [{ id: "you", name: "You", cluster: -1, weight: 2.2 }]
  const links: LivingLink[] = []
  const mutualId = new Map<string, string>()
  const degree = (name: string) => STAN_PEOPLE.filter((person) => person.mutual === name && person.action !== "follow").length
  ;[...new Set(STAN_PEOPLE.map((person) => person.mutual))]
    .sort((a, b) => degree(b) - degree(a))
    .forEach((name, index) => {
      const id = `demo-mutual-${index}`
      mutualId.set(name, id)
      nodes.push({
        id,
        name,
        cluster: 6,
        weight: Math.min(1.85, 1.15 + degree(name) * 0.04),
        line: "Mutual connection",
      })
      links.push({ a: "you", b: id })
    })
  STAN_GROUPS.forEach((group) => {
    const people = STAN_PEOPLE.filter((person) => person.group === group.id)
    people.forEach((person, index) => {
      const id = `demo-${group.id}-${index}`
      const viaId = mutualId.get(person.mutual)
      nodes.push({
        id,
        name: person.name,
        cluster: group.id,
        weight: index === 0 ? 1.7 : 0.55 + random() * 0.85,
        line: person.role,
        via: person.action !== "follow" && viaId ? { id: viaId, name: person.mutual } : undefined,
      })
      if (person.action !== "follow" && viaId) links.push({ a: id, b: viaId })
    })
    const ids = people.map((_, index) => `demo-${group.id}-${index}`)
    const hub = ids[0]
    for (let index = 1; index < ids.length; index++) links.push({ a: hub, b: ids[index] })
    for (let index = 1; index < ids.length; index++) {
      const next = ids[index + 1] ?? ids[1]
      if (next !== ids[index]) links.push({ a: ids[index], b: next })
      if (random() > 0.62 && index > 2) links.push({ a: ids[index], b: ids[1 + Math.floor(random() * (index - 1))] })
    }
    links.push({ a: "you", b: hub })
  })
  for (let cluster = 0; cluster < STAN_GROUPS.length; cluster++) {
    const next = (cluster + 1) % STAN_GROUPS.length
    links.push({ a: `demo-${cluster}-0`, b: `demo-${next}-0` })
    links.push({ a: `demo-${cluster}-1`, b: `demo-${next}-2` })
  }
  return { nodes, links, groups: DEMO_GROUPS }
}

const PLATFORM_CLUSTER: Record<string, number> = {
  X: 0,
  Instagram: 1,
  LinkedIn: 2,
  Contacts: 3,
  iMessage: 4,
  Luma: 5,
  Mutuals: 6,
}

const CLUSTER_LABEL = ["X", "Instagram", "LinkedIn", "Contacts", "Messages", "Events", "Mutuals"]

function groupsOf(nodes: LivingNode[]): LivingGroup[] {
  return [...new Set(nodes.filter((node) => node.id !== "you").map((node) => node.cluster))]
    .sort((a, b) => a - b)
    .map((id) => ({ id, label: CLUSTER_LABEL[id] ?? "Network" }))
}

/**
 * The signed-in person's own network: people StanOS already knows, tied the way their intros run,
 * or the sources they connected when no people have landed yet.
 */
export function graphFromNetwork(
  selfName: string,
  people: AccountPerson[],
  threads: AccountThread[],
  sources: string[],
): LivingModel {
  const named = people.filter((person) => person.name).slice(0, 360)
  if (!named.length) {
    const nodes: LivingNode[] = [
      { id: "you", name: selfName || "You", cluster: -1, weight: 1.8 },
      ...sources.map((name, index) => ({ id: `source:${name}`, name, cluster: index % 6, weight: 1.15 })),
    ]
    const built = {
      nodes,
      links: sources.map((name) => ({ a: "you", b: `source:${name}` })),
    }
    return { ...built, groups: groupsOf(built.nodes) }
  }

  const known = new Set(named.map((person) => person.id))
  const friends = new Set(threads.flatMap((thread) => (thread.friendId && known.has(thread.friendId) ? [thread.friendId] : [])))
  const urgent = new Set(threads.flatMap((thread) => (thread.needsYes ? [thread.personId, thread.friendId] : [])).filter((id): id is string => Boolean(id)))
  const byName = new Map(named.map((person) => [person.name, person]))
  const viaOf = (person: AccountPerson): GraphStep | undefined => {
    const match = person.tie.match(/^Via ([^.]+)\./)
    if (!match || match[1] === person.name) return undefined
    const mutual = byName.get(match[1])
    return mutual ? { id: mutual.id, name: mutual.name } : undefined
  }
  const nodes: LivingNode[] = [
    { id: "you", name: selfName || "You", cluster: -1, weight: 1.9 },
    ...named.map((person) => {
      const connector = STAN_CONNECTORS.indexOf(person.name)
      const stan = STAN_NAMES.has(person.name)
      return {
        id: person.id,
        name: person.name,
        cluster: PLATFORM_CLUSTER[person.platform] ?? 3,
        line: person.line,
        via: viaOf(person),
        weight: urgent.has(person.id) ? 1.85 : connector >= 0 ? 1.8 - connector * 0.01 : stan ? 1.62 : friends.has(person.id) ? 1.35 : 0.7 + (person.name.length % 5) * 0.08,
      }
    }),
  ]
  const links: LivingLink[] = []
  const seen = new Set<string>()
  const add = (a: string, b: string) => {
    if (!a || !b || a === b) return
    const key = a < b ? `${a}>${b}` : `${b}>${a}`
    if (seen.has(key)) return
    seen.add(key)
    links.push({ a, b })
  }
  for (const thread of threads) {
    if (thread.friendId && known.has(thread.friendId)) add("you", thread.friendId)
    if (thread.friendId && thread.personId && known.has(thread.friendId) && known.has(thread.personId)) add(thread.friendId, thread.personId)
    else if (thread.personId && known.has(thread.personId)) add("you", thread.personId)
  }
  const members = new Map<number, string[]>()
  for (const person of named) {
    const cluster = PLATFORM_CLUSTER[person.platform] ?? 3
    const list = members.get(cluster) ?? []
    list.push(person.id)
    members.set(cluster, list)
  }
  for (const ids of members.values()) {
    if (ids.length < 2) continue
    const hub = ids[0]
    add("you", hub)
    for (let index = 1; index < ids.length; index++) {
      add(hub, ids[index])
      if (index % 5 === 0) add(ids[index], ids[index - 1])
    }
  }
  for (const person of named) {
    const via = person.tie.match(/^Via ([^.]+)\./)
    const mutual = via && via[1] !== person.name ? byName.get(via[1]) : undefined
    if (mutual) add(mutual.id, person.id)
    const linked = links.some((link) => link.a === person.id || link.b === person.id)
    if (!linked) add("you", person.id)
  }
  return { nodes, links, groups: groupsOf(nodes) }
}

/** Cards for the people on the living graph, using the introduction map when a real route exists. */
export function networkCards(
  selfName: string,
  model: LivingModel,
  people: AccountPerson[],
  threads: AccountThread[],
): { nodes: GraphNode[]; counts: GraphModel["counts"] } {
  const graph = buildGraph(threads, people, selfName)
  const known = new Map(graph.nodes.map((node) => [node.id, node]))
  const peopleById = new Map(people.map((person) => [person.id, person]))
  const label = new Map(model.groups.map((group) => [group.id, group.label]))
  const nodes = model.nodes.map((node) => {
    const hit = known.get(node.id)
    if (hit) return hit
    const person = peopleById.get(node.id)
    const line = person?.line || node.line || label.get(node.cluster) || "In your network"
    const via = node.via
    return {
      id: node.id,
      name: node.name,
      line,
      x: 0,
      y: 0,
      role: node.id === "you" ? "you" : "target",
      tone: "progress",
      status: "",
      take: person?.tie ?? "",
      about: node.id === "you" ? "Your introduction map" : line,
      city: person?.city ?? "",
      platform: person?.platform ?? "",
      handle: person?.handle ?? "",
      audience: person?.audience,
      route: node.id === "you" ? [] : via
        ? [{ id: "you", name: selfName || "You" }, via, { id: node.id, name: node.name }]
        : [{ id: "you", name: selfName || "You" }, { id: node.id, name: node.name }],
      reach: [],
      self: node.id === "you",
    } satisfies GraphNode
  })
  return { nodes, counts: graph.counts }
}
