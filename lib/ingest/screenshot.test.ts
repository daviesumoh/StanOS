import assert from "node:assert/strict"
import { test } from "node:test"
import { guestsFromOcr, type OcrLine } from "./screenshot.ts"

let y = 0
const L = (text: string, dy = 0.05): OcrLine => ({ text, x: 0.1, y: (y += dy), w: 0.5, h: 0.03 })

test("luma-style guest list: names kept, UI chrome and counts dropped", () => {
  y = 0
  const lines = [L("9:41"), L("100%"), L("Guests"), L("12 Going"), L("Hana Host"), L("Host"), L("Gus Guest"), L("Going"), L("Ivy Invitee"), L("Approved"), L("+ 9 others"), L("See All")]
  assert.deepEqual(guestsFromOcr(lines).map((c) => c.name), ["Hana Host", "Gus Guest", "Ivy Invitee"])
})

test("instagram following: display name then @handle on the next line joins into one person", () => {
  y = 0
  const lines = [L("Following"), L("Gus Guest"), L("gus.draws", 0.02), L("Following"), L("ivy_makes"), L("Message"), L("Ivy"), L("2d")]
  const got = guestsFromOcr(lines)
  assert.deepEqual(got.map((c) => [c.name, c.handles.map((h) => h.handle)]), [
    ["Gus Guest", ["gus.draws"]],
    [null, ["ivy_makes"]],
    ["Ivy", []],
  ])
  assert.equal(got[0].source, "screenshot")
  assert.equal(got[0].handles[0].platform, "instagram")
})

test("a handle under a badge line still joins the name above (from a real Vision OCR run)", () => {
  y = 0
  const lines = ["Guests", "14 Going", "Hana Host", "Host", "Gus Guest", "Going", "@gus.draws", "Ivy Invitee", "Approved", "Mona Mutual", "+ 10 others"].map((t) => ({ ...L(t, 0.083), h: 0.045 }))
  assert.deepEqual(guestsFromOcr(lines).map((c) => [c.name, c.handles.map((h) => h.handle)]), [
    ["Hana Host", []], ["Gus Guest", ["gus.draws"]], ["Ivy Invitee", []], ["Mona Mutual", []],
  ])
})

test("followed by line", () => {
  y = 0
  const got = guestsFromOcr([L("Followed by priya.shah, noor_k and 12 others")])
  assert.deepEqual(got.map((c) => c.handles[0]?.handle), ["priya.shah", "noor_k"])
})

test("linkedin mutuals on the linkedin platform, degree badges dropped", () => {
  y = 0
  const got = guestsFromOcr([L("Mutual connections"), L("Mona Mutual"), L("2nd"), L("Connect"), L("Mona Mutual"), L("42 mutual connections")], "linkedin")
  assert.deepEqual(got.map((c) => c.name), ["Mona Mutual"])
})
