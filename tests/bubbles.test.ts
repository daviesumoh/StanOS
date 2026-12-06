import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { bubbles } from "@/lib/linq/send"

describe("link bubbles", () => {
  it("each link alone, text in order around it", () => {
    assert.deepEqual(bubbles("Connect Google. Gmail (headers only): https://c.example/g1\nCalendar: https://c.example/g2\nI'll text you once it's synced."),
      ["Connect Google. Gmail (headers only):", "https://c.example/g1", "Calendar:", "https://c.example/g2", "I'll text you once it's synced."])
  })
  it("a link at the end of a sentence keeps its punctuation out", () => {
    assert.deepEqual(bubbles("Your StanOS card: https://s.example/c/HCY7AG."), ["Your StanOS card:", "https://s.example/c/HCY7AG"])
  })
  it("no links: one message, unchanged", () => {
    assert.deepEqual(bubbles("What's your name?"), ["What's your name?"])
  })
  it("a mailto link is its own bubble too", () => {
    assert.deepEqual(bubbles("Tap to send:\nmailto:a%40b.com?subject=Hi"), ["Tap to send:", "mailto:a%40b.com?subject=Hi"])
  })
})

describe("texting like a person", () => {
  it("each paragraph is its own bubble; a burst is capped", () => {
    assert.deepEqual(bubbles("Found two people.\n\nRohan knows Maya well.\n\nWant me to ask Rohan? YES or NO."), ["Found two people.", "Rohan knows Maya well.", "Want me to ask Rohan? YES or NO."])
    assert.deepEqual(bubbles("Line one\nline two"), ["Line one\nline two"], "single newlines stay in one bubble")
    const many = Array.from({ length: 9 }, (_, i) => `p${i}`).join("\n\n")
    const b = bubbles(many)
    assert.equal(b.length, 6)
    assert.equal(b[5], "p5\n\np6\n\np7\n\np8")
    // Past the cap, links still keep their own bubbles.
    const withLinks = ["a", "b", "c", "d", "e", "Outlook:", "https://x.example/o", "Eventbrite:", "https://x.example/e", "f"].join("\n\n")
    const w = bubbles(withLinks)
    assert.ok(w.includes("https://x.example/o") && w.includes("https://x.example/e"), JSON.stringify(w))
  })
})
