// Next.js bundles instrumentation.ts apart from the routes, so a server process can hold two
// copies of a module. State the copies must agree on (the network loaded at startup, its index
// and version, queued writes, shutdown hooks) lives on globalThis. Two copies are loaded here
// by importing each module under a second URL.
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, test } from "node:test"

// Each copy builds its own network from this file, as the server does from STANOS_DEMO_TEAM.
const file = path.join(mkdtempSync(path.join(tmpdir(), "stanos-copies-")), "network.json")
writeFileSync(file, JSON.stringify({ people: [{ id: "from-file", name: "File" }], handles: [], follows: [], users: [], connections: [] }))
process.env.STANOS_NETWORK = file

const copy = (file: string, tag: string) => import(`${pathToFileURL(path.resolve(file)).href}?${tag}`)

describe("two copies of a module in one process", () => {
  test("a network loaded through one copy is the network the other reads, index and version included", async () => {
    const a = await copy("lib/tools/network-data.ts", "a")
    const b = await copy("lib/tools/network-data.ts", "b")
    assert.notEqual(a.fillNetwork, b.fillNetwork, "these are two module instances")
    const versionBefore = b.networkVersion()
    a.fillNetwork(a.network, { people: [{ id: "loaded" }], handles: [], follows: [], users: [], connections: [] })
    assert.equal(b.network, a.network)
    assert.equal(b.personById("loaded")?.id, "loaded")
    assert.notEqual(b.networkVersion(), versionBefore)
  })

  test("shutdown hooks are registered once, whichever copy registers them", async () => {
    const before = process.listenerCount("SIGTERM")
    const a = await copy("lib/cache.ts", "a")
    const b = await copy("lib/cache.ts", "b")
    a.onShutdown(() => {})
    b.onShutdown(() => {})
    assert.ok(process.listenerCount("SIGTERM") <= before + 1)
  })
})
