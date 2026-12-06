import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { matchNetworkAsk, type AskPerson } from "@/lib/network/ask-graph"

function person(patch: Partial<AskPerson> & Pick<AskPerson, "id" | "name">): AskPerson {
  return {
    line: "",
    city: "Toronto",
    about: "",
    take: "",
    status: "",
    tone: "progress",
    route: [{ id: "you", name: "You" }, { id: patch.id, name: patch.name }],
    ...patch,
  }
}

describe("network ask", () => {
  const people = [
    person({
      id: "aisha",
      name: "Aisha Rahman",
      line: "Event producer · @aishaproduces",
      about: "Event producer",
      take: "Tara Singh works with Aisha Rahman on Creator Week every year.",
      tone: "done",
      route: [{ id: "you", name: "You" }, { id: "tara", name: "Tara Singh" }, { id: "aisha", name: "Aisha Rahman" }],
    }),
    person({ id: "crowd", name: "Amina Okonkwo", line: "Event producer", about: "Produces nights and creator gatherings." }),
    person({ id: "omar", name: "Omar Haddad", line: "Angel investor", take: "Luke knows Omar Haddad.", tone: "progress", route: [{ id: "you", name: "You" }, { id: "luke", name: "Luke" }, { id: "omar", name: "Omar Haddad" }] }),
    person({ id: "noah", name: "Noah Patel", line: "Investor", tone: "closed", route: [{ id: "you", name: "You" }, { id: "davies", name: "Davies" }, { id: "noah", name: "Noah Patel" }] }),
    person({ id: "riley", name: "Riley Cho", line: "Designer", tone: "closed" }),
  ]

  it("zooms a host ask onto the person you can actually reach", () => {
    const hit = matchNetworkAsk("I need someone to host an event with", people)
    assert.equal(hit?.id, "aisha")
    assert.equal(hit?.follow, false)
    assert.match(hit?.reply ?? "", /Tara Singh/)
  })

  it("follows when the mutual is still unknown", () => {
    const hit = matchNetworkAsk("Follow someone I might already know", people)
    assert.equal(hit?.id, "crowd")
    assert.equal(hit?.follow, true)
    assert.match(hit?.reply ?? "", /doesn't have that person yet/)
  })

  it("follows a named person when nobody on the graph connects you", () => {
    const hit = matchNetworkAsk("Follow Riley Cho", people)
    assert.equal(hit?.id, "riley")
    assert.equal(hit?.follow, true)
  })

  it("prefers an open investor path over a closed one", () => {
    const hit = matchNetworkAsk("Who can introduce me to an investor?", people)
    assert.equal(hit?.id, "omar")
    assert.equal(hit?.follow, false)
  })
})