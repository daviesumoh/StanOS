import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { ConnectRow } from "@/lib/account/connections"
import { connectedSourceNames, connectionRows, hasConnectedNetwork } from "@/lib/account/connections"
import { emptyProfile } from "@/lib/auth/types"
import { demoGraph, graphFromNetwork } from "@/components/ui/living-graph-data"
import type { AccountPerson, AccountThread } from "@/lib/account/activity"
import { networkPeople } from "@/lib/account/network-people"
import type { Person } from "@/lib/tools/types"
process.env.X_ENABLED = "on" // these tests cover the X features themselves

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
    const graph = graphFromNetwork("Rohan", people, threads)
    assert.deepEqual(graph.nodes.map((node) => node.name).sort(), ["Ada Lovelace", "Rohan"])
    assert.deepEqual(graph.links, [{ a: "you", b: "p1" }])
  })

  it("does not invent relationships between people on the same platform", () => {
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
    const graph = graphFromNetwork("Rohan", people, [])
    assert.equal(graph.nodes.length, 7)
    assert.ok(graph.links.some((link) => link.a === "you" && link.b === "p0"))
    assert.equal(graph.links.length, 6)
    assert.ok(graph.links.every((link) => link.a === "you"))
  })

  it("keeps the Stan demo for a new account and never draws connected sources as people", () => {
    // Authorization can finish before any contacts have synced.
    const rows = [row("Network", "Account connected", "X"), row("Calendars", "Connected", "Gmail")]
    assert.equal(hasConnectedNetwork(rows), true)
    const graph = graphFromNetwork("New account", networkPeople([], []), [])
    assert.deepEqual(graph, demoGraph())
    assert.equal(graph.nodes.some((node) => node.name === "X" || node.name === "Gmail" || node.id.startsWith("source:")), false)
  })

  it("also restores the demo for an existing account with X already connected", () => {
    const user = { id: "existing", email: "existing@example.com", profile: emptyProfile("Existing account") }
    const rows = connectionRows(user, [{
      user_id: user.id, provider: "x", external_id: "already-connected", status: "active", connected_at: "2025-01-01T00:00:00Z",
    }])
    assert.equal(rows.find((row) => row.name === "X")?.state, "Account connected")
    assert.deepEqual(graphFromNetwork(user.profile.name, networkPeople([], []), []), demoGraph())
  })

  it("switches to imported people even before the first introduction", () => {
    const imported: Person = {
      id: "imported-ada", name: "Ada Lovelace", bio: null, city: "Toronto", org: null, role: "Engineer",
      handles: [{ platform: "x", handle: "ada", followers: null, platform_user_id: null }], is_user: false,
    }
    const people = networkPeople([], [imported])
    const graph = graphFromNetwork("New account", people, [])
    assert.deepEqual(graph.nodes.map((node) => node.name), ["New account", "Ada Lovelace"])
    assert.deepEqual(graph.links, [{ a: "you", b: "imported-ada" }])
    assert.equal(people[0].platform, "X")
    assert.equal(people[0].profileUrl, "https://x.com/ada")
    // Intro metadata takes precedence when the same person appears in both lists.
    const inIntro = { ...people[0], tie: "Via Grace.", audience: "100 followers on X" }
    assert.deepEqual(networkPeople([inIntro], [imported]), [inIntro])
    assert.deepEqual(graphFromNetwork("New account", networkPeople([], []), []), demoGraph())
  })

  it("keeps the demo when imported people have no usable identity", () => {
    const unnamed: Person = { id: "unnamed", name: " ", bio: null, city: null, org: null, role: null, handles: [], is_user: false }
    assert.deepEqual(graphFromNetwork("New account", networkPeople([], [unnamed]), []), demoGraph())
  })
})
