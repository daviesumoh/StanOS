import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { ConnectRow } from "@/lib/account/connections"
import { connectedSourceNames, hasConnectedNetwork } from "@/lib/account/connections"
import { demoGraph, graphFromNetwork } from "@/components/ui/living-graph-data"
import type { AccountPerson, AccountThread } from "@/lib/account/activity"

function row(group: string, state: string, name = group): ConnectRow {
  return { group, name, detail: "", state, action: { kind: "link", label: "Open", href: "/" }, disconnect: null }
}

describe("network home", () => {
  it("treats a phone or a store link as not yet a network", () => {
    assert.equal(hasConnectedNetwork([row("Messaging", "Number saved")]), false)
    assert.equal(hasConnectedNetwork([row("Store", "Store link saved", "Stan store")]), false)
    assert.equal(hasConnectedNetwork([row("Network", "Profile added", "X")]), false)
    assert.equal(hasConnectedNetwork([row("Network", "Not added", "Instagram")]), false)
  })

  it("counts an imported network or a connected calendar", () => {
    const rows = [row("Messaging", "Number saved"), row("Calendars", "Connected", "Gmail"), row("Network", "Connections imported", "Contacts")]
    assert.equal(hasConnectedNetwork(rows), true)
    assert.deepEqual(connectedSourceNames(rows), ["Gmail", "Contacts"])
  })

  it("builds a dense sample graph with intact links", () => {
    const graph = demoGraph()
    assert.ok(graph.nodes.length >= 70)
    assert.ok(graph.links.length >= 80)
    assert.ok(graph.nodes.some((node) => node.name === "Ruby Lightbourn"))
    assert.ok(graph.nodes.some((node) => node.name === "Ricky Patel"))
    assert.ok(graph.nodes.some((node) => node.name === "Jay Chopra"))
    const ruby = graph.nodes.find((node) => node.name === "Ruby Lightbourn")
    assert.equal(ruby?.via?.name, "Brydon")
    const alyssa = graph.nodes.find((node) => node.name === "Alyssa Williams")
    assert.equal(alyssa?.via, undefined)
    const ids = new Set(graph.nodes.map((node) => node.id))
    for (const link of graph.links) {
      assert.equal(ids.has(link.a), true)
      assert.equal(ids.has(link.b), true)
    }
  })

  it("draws the signed-in person's people, not the sample cast", () => {
    const people = [{
      id: "p1", name: "Ada Lovelace", line: "", tone: "", city: "", handle: "", platform: "X", tie: "", source: "", profileUrl: null,
    }] satisfies AccountPerson[]
    const threads = [{ personId: "p1", friendId: null }] as AccountThread[]
    const graph = graphFromNetwork("Rohan", people, threads, ["Gmail"])
    assert.deepEqual(graph.nodes.map((node) => node.name).sort(), ["Ada Lovelace", "Rohan"])
    assert.deepEqual(graph.links, [{ a: "you", b: "p1" }])
  })

  it("ties a cluster of people to one hub", () => {
    const people = Array.from({ length: 6 }, (_, index) => ({
      id: `p${index}`,
      name: `Person ${index}`,
      line: "",
      tone: "",
      city: "",
      handle: "",
      platform: "X",
      tie: "",
      source: "",
      profileUrl: null,
    })) satisfies AccountPerson[]
    const graph = graphFromNetwork("Rohan", people, [], [])
    assert.equal(graph.nodes.length, 7)
    assert.ok(graph.links.some((link) => link.a === "you" && link.b === "p0"))
    assert.ok(graph.links.some((link) => (link.a === "p0" && link.b === "p3") || (link.a === "p3" && link.b === "p0")))
  })

  it("uses connected sources when no people have landed", () => {
    const graph = graphFromNetwork("Rohan", [], [], ["Gmail", "X"])
    assert.deepEqual(graph.nodes.map((node) => node.name), ["Rohan", "Gmail", "X"])
    assert.equal(graph.links.length, 2)
  })
})