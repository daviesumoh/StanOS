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
