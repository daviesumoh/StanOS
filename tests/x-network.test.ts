import assert from "node:assert/strict"
import { beforeEach, it } from "node:test"
import { clearCache } from "@/lib/cache"
import { createMemoryStore } from "@/lib/db/memory"
import { ensureXNetworkSync, runXNetworkJob, xNetworkStatus, type XNetworkJob } from "@/lib/sync/x-network"
import type { ComposioOptions } from "@/lib/sync/composio"
import { connectionsOfUser, personByHandle } from "@/lib/tools/network-data"
import { accountNetworkGraph } from "@/lib/account/network-graph"
import { graphFromNetwork } from "@/components/ui/living-graph-data"
import { livingSeatIds } from "@/components/ui/LivingNetwork"
process.env.X_ENABLED = "on" // these tests cover the X features themselves

beforeEach(() => clearCache("x-network"))
const now = new Date("2026-12-06T12:00:00Z")
const alice = { id: "101", username: "regression_alice", name: "Ricky Patel" }
const bob = { id: "102", username: "regression_bob", name: "Bob" }

async function setup() {
  const store = createMemoryStore()
  const { user } = store.createUser({ phone: "+14165550199" })
  await store.upsertAccount({ userId: user.id, provider: "x", externalId: "ca_network" })
  await ensureXNetworkSync(store, user.id, now)
  return { store, user }
}

it("repairs an existing X connection once, imports every page, and draws real peer links", async () => {
  const { store, user } = await setup()
  await ensureXNetworkSync(store, user.id, now)
  assert.equal(store.snapshot().jobs.length, 1)
  const requests: Array<{ endpoint: string; parameters: Array<{ name: string; value: string }> }> = []
  const options: ComposioOptions = { apiKey: "test", fetch: async (_url, init) => {
    const body = JSON.parse(init?.body ?? "{}")
    assert.equal(body.user_id, user.id)
    assert.equal(body.connected_account_id, "ca_network")
    requests.push(body)
    const cursor = body.parameters.find((p: { name: string }) => p.name === "pagination_token")?.value
    const data = body.endpoint === "/2/users/me" ? { data: { id: "100", username: "me", name: "Me" } }
      : body.endpoint === "/2/users/100/following" ? cursor ? { data: [bob], meta: {} } : { data: [alice], meta: { next_token: "page2" } }
      : body.endpoint === "/2/users/100/followers" ? { data: [alice], meta: {} }
      : body.endpoint === "/2/users/101/following" ? { data: [bob, { id: "999", username: "unrelated", name: "Unrelated" }], meta: {} }
      : { meta: { result_count: 0 } }
    return { ok: true, status: 200, json: async () => ({ status: 200, data }), text: async () => "" }
  } }
  for (let index = 0; index < store.snapshot().jobs.length; index++) {
    assert.ok(index < 15, "pagination terminates")
    const job = store.snapshot().jobs[index]
    await runXNetworkJob(store, user, job.payload as XNetworkJob, new Date(job.run_at), options)
  }
  assert.equal(xNetworkStatus(user.id)?.state, "complete")
  assert.equal(connectionsOfUser(user.id).length, 2)
  assert.equal(connectionsOfUser(user.id).find((c) => c.person_id === personByHandle("x", alice.username)?.id)?.follows_me, true)
  assert.ok(requests.some((r) => r.parameters.some((p) => p.name === "pagination_token" && p.value === "page2")))
  assert.equal(personByHandle("x", "unrelated"), null)
  const { people, relationships } = accountNetworkGraph(user, [])
  const model = graphFromNetwork("Me", people, [], relationships)
  const a = personByHandle("x", alice.username)!.id, b = personByHandle("x", bob.username)!.id
  assert.ok(model.links.some((l) => l.a === a && l.b === b || l.a === b && l.b === a))
  assert.deepEqual(new Set(livingSeatIds(model)), new Set(["you", a, b]), "Ricky does not hide Bob")
})

it("keeps all 400 people visible and does not connect strangers by their platform", () => {
  const people = Array.from({ length: 400 }, (_, i) => ({ id: `visible-${i}`, name: i === 0 ? "Ricky Patel" : `Person ${i}`, line: "", tone: "", city: "", handle: "", platform: "X", tie: "", source: "", profileUrl: null }))
  const model = graphFromNetwork("Me", people, [])
  assert.equal(livingSeatIds(model).length, 401)
  assert.ok(model.links.every((l) => l.a === "you"))
})

it("retries a rate-limited page with its cursor and stops after disconnect", async () => {
  const { store, user } = await setup()
  const job: XNetworkJob = { xNetwork: { account: "ca_network", self: "100", phase: "following", cursor: "resume" } }
  const options: ComposioOptions = { apiKey: "test", fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 429 }), text: async () => "" }) }
  await runXNetworkJob(store, user, job, now, options)
  assert.equal(xNetworkStatus(user.id)?.state, "error")
  const retry = store.snapshot().jobs.at(-1)!
  assert.deepEqual(retry.payload, job)
  assert.equal(retry.run_at, new Date(now.getTime() + 15 * 60_000).toISOString())
  await store.revokeAccount(user.id, "x")
  await runXNetworkJob(store, user, job, now, { apiKey: "test", fetch: async () => { throw new Error("must not fetch") } })
  assert.equal(store.snapshot().jobs.length, 2)
})

it("keeps permission failures visible without claiming a completed import", async () => {
  const { store, user } = await setup()
  await runXNetworkJob(store, user, { xNetwork: { account: "ca_network" } }, now, { apiKey: "test", fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 403 }), text: async () => "" }) })
  assert.equal(xNetworkStatus(user.id)?.state, "error")
  assert.match(xNetworkStatus(user.id)!.message, /permissions/)
  assert.equal(store.snapshot().jobs.length, 1)
})

it("skips an inaccessible peer and reports missing connections after finishing", async () => {
  const { store, user } = await setup()
  const job: XNetworkJob = { xNetwork: { account: "ca_network", self: "100", phase: "peers", peers: [{ id: "101", person: "private-peer" }], peer: 0 } }
  await runXNetworkJob(store, user, job, now, { apiKey: "test", fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 403 }), text: async () => "" }) })
  const next = store.snapshot().jobs.at(-1)!.payload as XNetworkJob
  assert.equal(next.xNetwork.peer, 1)
  await runXNetworkJob(store, user, next, now)
  assert.equal(xNetworkStatus(user.id)?.state, "partial")
  assert.match(xNetworkStatus(user.id)!.message, /1 accounts could not be read/)
})
