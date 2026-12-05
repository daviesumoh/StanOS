import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { finish, isCancel, isSend, reviseByRules, reviseDraft } from "@/lib/intros/revise"

const draft = "Hey Priya, Alex wants to connect with Jess about a collab around the Brand Deals Workshop. You and Jess follow each other, so an intro from you would carry weight. Up for it? YES or NO."
const r = (feedback: string) => reviseByRules({ draft, feedback, requester: "Alex", recipient: "Priya" })

describe("revising an ask from feedback", () => {
  it("send and cancel words", () => {
    for (const t of ["send", "Send it!", "looks good", "lgtm", "ok", "yes"]) assert.equal(isSend(t), true, t)
    for (const t of ["cancel", "don't send", "nah", "skip"]) assert.equal(isCancel(t), true, t)
    assert.equal(isSend("send it but shorter"), false)
  })
  it("shorter keeps the opening and the question", () => {
    assert.equal(r("make it shorter"), "Hey Priya, Alex wants to connect with Jess about a collab around the Brand Deals Workshop. Up for it? YES or NO.")
  })
  it("adds the user's words, attributed", () => {
    assert.equal(r("mention I'm free Saturday"), draft.replace(" Up for it?", " Alex says: I'm free Saturday. Up for it?"))
    assert.match(r("add that Jess's last collab did 2M views") ?? "", /Jess's last collab did 2M views\. Up for it\? YES or NO\.$/)
  })
  it("removes a topic, including from inside the opening", () => {
    assert.equal(r("don't mention the Brand Deals Workshop"), "Hey Priya, Alex wants to connect with Jess about a collab. You and Jess follow each other, so an intro from you would carry weight. Up for it? YES or NO.")
    assert.equal(r("remove the bit about follow each other"), "Hey Priya, Alex wants to connect with Jess about a collab around the Brand Deals Workshop. Up for it? YES or NO.")
    assert.equal(r("don't mention pizza"), null)
  })
  it("tone changes", () => {
    assert.match(r("more casual") ?? "", /^Hey Priya! .* would mean a lot\. Would you be down\? YES or NO\.$/)
    assert.match(r("make it more professional") ?? "", /^Hi Priya, .*Would you be open to making the introduction\? YES or NO\.$/)
  })
  it("takes a whole replacement, and still ends with a question", () => {
    assert.equal(r('"Priya! Can you intro me to Jess? Workshop idea."'), "Priya! Can you intro me to Jess? Workshop idea. Up for it? YES or NO.")
    assert.equal(r("hey priya could you connect me w jess for a collab?"), "hey priya could you connect me w jess for a collab?")
    assert.equal(r("say: Priya, quick favour: intro me to Jess?"), "Priya, quick favour: intro me to Jess?")
  })
  it("gives up rather than guessing", () => {
    assert.equal(r("hmm idk"), null)
  })
  it("finish caps length, flattens lines and needs a question", () => {
    assert.ok(finish("a ".repeat(400)).length <= 520)
    assert.doesNotMatch(finish("line one\nline two?"), /\n/)
    assert.match(finish("No question here."), /Up for it\? YES or NO\.$/)
  })
  it("uses an LLM reviser when given, rules when it fails", async () => {
    const llm = async () => "Priya, would you intro me to Jess?"
    assert.equal(await reviseDraft({ draft, feedback: "rewrite it", requester: "Alex", recipient: "Priya" }, llm), "Priya, would you intro me to Jess?")
    const broken = async () => { throw new Error("timeout") }
    assert.match((await reviseDraft({ draft, feedback: "make it shorter", requester: "Alex", recipient: "Priya" }, broken)) ?? "", /^Hey Priya, .* Up for it\? YES or NO\.$/)
  })
})

describe("Qodo fixes on #14 (revise)", () => {
  it("every revision is at most 480 characters, including the added question", () => {
    for (const long of ["word ".repeat(200), '"' + "x".repeat(900) + '"']) {
      const out = reviseByRules({ draft, feedback: long.startsWith('"') ? long : `say: ${long}`, requester: "Alex", recipient: "Priya" })
      assert.ok(out && out.length <= 480, `${out?.length}`)
      assert.match(out ?? "", /\?( YES or NO\.)?$/)
    }
  })
  it("a bare YES or NO. without a question gets a real question", () => {
    assert.equal(finish("Priya, intro me to Jess. YES or NO."), "Priya, intro me to Jess. Up for it? YES or NO.")
    assert.equal(finish("Priya, intro me to Jess? YES or NO."), "Priya, intro me to Jess? YES or NO.")
  })
  it("removing a topic that only appears in the closing question replaces the question", () => {
    const target = "Hi Jess, Priya wants to introduce you to Alex about a collab. Want me to put you in a group chat? YES or NO."
    assert.equal(reviseByRules({ draft: target, feedback: "don't mention the group chat", requester: "Alex", recipient: "Jess" }),
      "Hi Jess, Priya wants to introduce you to Alex about a collab. Up for it? YES or NO.")
  })
})
