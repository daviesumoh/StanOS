// The keyword part of hybrid people search: a query word found inside a longer word in a bio
// ("waterloo" in "@uwaterloo") counts, but a short one ("cs" in "physics") doesn't.
import assert from "node:assert/strict"
import { test } from "node:test"
import { keywordScore } from "@/lib/embed/search.ts"

const aaron = { id: "a", name: "Aaron", bio: "math + cs @uwaterloo | swe @magichourai (yc w24)" }

test("a query word inside a longer bio word matches", () => {
  assert.equal(keywordScore("waterloo", aaron), 1)
  assert.equal(keywordScore("cs at waterloo swe at yc startup", aaron), 0.8, "only 'startup' is missing")
})

test("a short query word does not match inside another word", () => {
  assert.equal(keywordScore("cs", { id: "p", bio: "physics teacher" }), 0)
})

test("prefix matches still work both ways", () => {
  assert.equal(keywordScore("tutorial", { id: "j", bio: "Makeup tutorials" }), 1)
  assert.equal(keywordScore("tutorials", { id: "j", bio: "Makeup tutorial" }), 1)
})
