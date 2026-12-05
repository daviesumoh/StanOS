import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { shortReply } from "@/lib/approval"

describe("short replies", () => {
  it("reads punctuated yes and no", () => {
    for (const t of ["yes", "YES", "sure!", "yes.", "Yeah!!", "yep", " y ", "👍", '"yes"']) assert.equal(shortReply(t), "yes", t)
    for (const t of ["no", "No.", "nah!", "nope", "pass", "no thanks", "Not interested.", "I'll pass"]) assert.equal(shortReply(t), "no", t)
    for (const t of ["yes please", "Sure thing!", "for sure"]) assert.equal(shortReply(t), "yes", t)
  })
  it("leaves longer replies to the agent", () => {
    for (const t of ["yes but later", "sure, tell her it's about the workshop", "maybe", "", "!!"]) assert.equal(shortReply(t), null, t)
  })
})
