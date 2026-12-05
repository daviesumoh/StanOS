import assert from "node:assert/strict"
import { test } from "node:test"
import { ApifyError, estimateUsd, followingOf, instagramProfiles, runActor } from "./apify.ts"

function fakeFetch(rows: unknown, status = 200) {
  const calls: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }[] = []
  const f = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    calls.push({ url, init })
    return { ok: status < 300, status, json: async () => rows }
  }
  return { f, calls }
}

test("runActor posts input with a bearer token and a spend cap", async () => {
  const { f, calls } = fakeFetch([{ a: 1 }])
  const rows = await runActor("owner~actor", { x: 1 }, { token: "t", fetch: f, maxChargeUsd: 0.25 })
  assert.deepEqual(rows, [{ a: 1 }])
  assert.match(calls[0].url, /^https:\/\/api\.apify\.com\/v2\/acts\/owner~actor\/run-sync-get-dataset-items\?/)
  assert.match(calls[0].url, /maxTotalChargeUsd=0\.25/)
  assert.doesNotMatch(calls[0].url, /token=/) // never in the URL, where logs keep it
  assert.equal(calls[0].init!.headers!.Authorization, "Bearer t")
  assert.deepEqual(JSON.parse(calls[0].init!.body!), { x: 1 })
})

test("runActor explains a missing token and a timeout", async () => {
  const saved = process.env.APIFY_TOKEN
  delete process.env.APIFY_TOKEN
  await assert.rejects(runActor("a~b", {}, { fetch: fakeFetch([]).f }), /APIFY_TOKEN is not set/)
  if (saved) process.env.APIFY_TOKEN = saved
  await assert.rejects(runActor("a~b", {}, { token: "t", fetch: fakeFetch(null, 408).f }), (e: ApifyError) => e.status === 408)
  await assert.rejects(runActor("a~b", {}, { token: "t", fetch: fakeFetch(null, 402).f }), /402/)
})

test("Instagram following: rows deduped, handles normalised, completeness from row count", async () => {
  const { f, calls } = fakeFetch([
    { username: "Priya.Glow", full_name: "Priya Shah", id: "11" },
    { username: "priya.glow", full_name: "Priya Shah", id: "11" },
    { username: "bigbrand", id: "12" },
    { nothing: true },
  ])
  const list = await followingOf("instagram", "@Jess", 100, { token: "t", fetch: f })
  assert.deepEqual(JSON.parse(calls[0].init!.body!), { Account: ["jess"], resultsLimit: 100 })
  assert.equal(list.follower, "jess")
  assert.deepEqual(list.following.map((x) => x.handle), ["priya.glow", "bigbrand"])
  assert.equal(list.complete, true) // 4 rows < 100 asked: the actor reached the end
  const full = await followingOf("instagram", "jess", 25, { token: "t", fetch: fakeFetch(Array.from({ length: 25 }, (_, i) => ({ username: `u${i}` }))).f })
  assert.equal(full.complete, false) // hit the limit: there may be more
})

test("TikTok and X following map their own field names", async () => {
  const tt = await followingOf("tiktok", "baker", 50, { token: "t", fetch: fakeFetch([
    { connectionType: "following", authorMeta: { name: "CakeCo", nickName: "Cake Co", id: "9" } },
    { connectionType: "follower", authorMeta: { name: "fan1" } },
  ]).f })
  assert.deepEqual(tt.following, [{ handle: "cakeco", platform_user_id: "9", name: "Cake Co" }])
  const x = await followingOf("x", "dev", 10, { token: "t", fetch: fakeFetch([{ screen_name: "Vercel", name: "Vercel", id_str: "4" }]).f })
  assert.deepEqual(x.following, [{ handle: "vercel", platform_user_id: "4", name: "Vercel" }])
})

test("Instagram profiles and a cost estimate", async () => {
  const [p] = await instagramProfiles(["Priya.Glow"], { token: "t", fetch: fakeFetch([{ username: "priya.glow", fullName: "Priya Shah", biography: "skincare", followersCount: 52000, followsCount: "800", id: 11 }]).f })
  assert.deepEqual(p, { platform: "instagram", handle: "priya.glow", platform_user_id: "11", name: "Priya Shah", bio: "skincare", followers: 52000, following: 800, url: "https://instagram.com/priya.glow" })
  assert.equal(estimateUsd("instagram", 20), 10)
  assert.equal(estimateUsd("x", 20), 2.8)
})
