import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { AccountPerson, AccountThread } from "@/lib/account/activity"
import { buildGraph, GRAPH_H, GRAPH_W } from "@/components/ui/graph-data"

const person = (id: string, name: string): AccountPerson => ({ id, name, line: "Role · Org", tone: "#5B4BFF", city: "Toronto", handle: `@${id}`, platform: "X", tie: `Reason for ${name}`, source: "", profileUrl: null })

function thread(target: string, friend: string | null, status: string, needsYes = false): AccountThread {
  return {
    id: `t-${target}`, name: target, handle: "", preview: "", time: "", tone: "", status, city: "", path: `Path to ${target}`, channel: "", ask: "",
    needsYes, reviewing: false, recipient: "", personId: target, friendId: friend, messages: [],
  }
}

describe("introduction map layout", () => {
  const connectors = Array.from({ length: 8 }, (_, i) => `c${i}`)
  const targets = Array.from({ length: 24 }, (_, i) => `p${i}`)
  const threads = targets.map((id, i) => thread(id, connectors[i % connectors.length], i % 4 === 0 ? "Introduction shared" : i % 4 === 1 ? "Waiting for Someone" : i % 4 === 2 ? "Ready to ask" : "No reply this time", i % 4 === 2))
  const people = [...connectors, ...targets].map((id) => person(id, `Person ${id}`))
  const graph = buildGraph(threads, people, "Rohan")

  it("keeps everyone on the canvas and apart from each other", () => {
    assert.equal(graph.nodes.length, 1 + connectors.length + targets.length)
    for (const node of graph.nodes) {
      assert.ok(node.x > 40 && node.x < GRAPH_W - 40 && node.y > 40 && node.y < GRAPH_H - 40, `${node.id} is on the canvas`)
    }
    let closest = Infinity
    for (const a of graph.nodes) for (const b of graph.nodes) if (a.id < b.id) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y))
    assert.ok(closest >= 60, `nodes are at least 60px apart (closest ${closest.toFixed(0)})`)
  })

  it("puts connectors on the inner ring and who they reach on the outer ring", () => {
    const dist = (id: string) => {
      const node = graph.nodes.find((item) => item.id === id)!
      return Math.hypot(node.x - GRAPH_W / 2, node.y - GRAPH_H / 2)
    }
    for (const id of connectors) assert.ok(dist(id) < 250, `${id} is near you`)
    for (const id of targets) assert.ok(dist(id) > 300, `${id} is further out`)
    assert.equal(graph.nodes.find((node) => node.id === "c0")?.role, "connector")
    assert.equal(graph.nodes.find((node) => node.id === "p0")?.role, "target")
    assert.deepEqual(graph.nodes.find((node) => node.id === "p0")?.route.map((step) => step.id), ["you", "c0", "p0"])
    assert.equal(graph.nodes.find((node) => node.id === "c0")?.reach.length, 3)
  })

  it("counts routes by state and keeps every state an edge runs through", () => {
    assert.deepEqual(graph.counts, { all: 24, attention: 6, progress: 6, done: 6, closed: 6 })
    // c0 reaches p0 (done), p8 (done) and p16 (done); c2 reaches p2 (needs you), p10, p18.
    const toC0 = graph.edges.find((edge) => edge.a === "you" && edge.b === "c0")
    assert.deepEqual(toC0?.tones, ["done"])
    const toC1 = graph.edges.find((edge) => edge.a === "you" && edge.b === "c1")
    assert.equal(toC1?.tone, "progress")
  })

  it("draws a direct ask, and the most urgent state wins on a shared edge", () => {
    const mixed = buildGraph(
      [thread("a", "c", "Introduction shared"), thread("b", "c", "Ready to ask", true), thread("d", null, "Waiting for a reply")],
      [person("a", "A"), person("b", "B"), person("c", "C"), person("d", "D")],
      "Rohan",
    )
    const ask = mixed.edges.find((edge) => edge.a === "you" && edge.b === "c")
    assert.equal(ask?.tone, "attention")
    assert.deepEqual([...(ask?.tones ?? [])].sort(), ["attention", "done"])
    assert.ok(mixed.edges.some((edge) => edge.a === "you" && edge.b === "d" && edge.kind === "ask"))
  })

  it("drops routes through people with no profile instead of drawing to nowhere", () => {
    const sparse = buildGraph([thread("a", "ghost", "Waiting for Someone")], [person("a", "A")], "Rohan")
    assert.ok(sparse.edges.every((edge) => sparse.nodes.some((node) => node.id === edge.a) && sparse.nodes.some((node) => node.id === edge.b)))
  })
})
