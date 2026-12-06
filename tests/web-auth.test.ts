// Login messages, sign-up's all-or-nothing check, and redirects to the public address.
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

process.env.STANOS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "stanos-web-"))
delete process.env.STANOS_NETWORK

describe("web auth and redirects", () => {
  it("login says which part is wrong", async () => {
    const { createAccount, loginProblem } = await import("@/lib/auth/store")
    await createAccount({ name: "Ada", email: "ada@example.com", password: "correct-horse-1", phone: "+12055550100" })
    assert.equal(await loginProblem("nobody@example.com"), "no_account")
    assert.equal(await loginProblem("ADA@example.com"), "wrong_password")
  })

  it("redirects use the public address, never the container's", async () => {
    const { appUrl } = await import("@/lib/app-url")
    delete process.env.STANOS_PUBLIC_URL
    const behindProxy = new Request("https://localhost:8080/api/accounts/x/connect", { headers: { host: "localhost:8080", "x-forwarded-host": "stanos.example.app", "x-forwarded-proto": "https" } })
    assert.equal(appUrl("/connect/x?error=x", behindProxy).toString(), "https://stanos.example.app/connect/x?error=x")
    const local = new Request("http://localhost:3000/api/x", { headers: { host: "localhost:3000" } })
    assert.equal(appUrl("/connect", local).origin, "http://localhost:3000")
    process.env.STANOS_PUBLIC_URL = "https://stanos-production.up.railway.app/"
    assert.equal(appUrl("/connect", behindProxy).toString(), "https://stanos-production.up.railway.app/connect")
    delete process.env.STANOS_PUBLIC_URL
  })
})

describe("social handles from the web form", () => {
  it("keeps dotted usernames and reads links", async () => {
    const { normalizeHandle } = await import("@/lib/auth/validate")
    assert.equal(normalizeHandle("@mike.jones"), "mike.jones")
    assert.equal(normalizeHandle("mike.jones"), "mike.jones")
    assert.equal(normalizeHandle("https://www.instagram.com/mike.jones/"), "mike.jones")
    assert.equal(normalizeHandle("linkedin.com/in/luke-blom"), "luke-blom")
    assert.equal(normalizeHandle("x.com/lukeblomm"), "lukeblomm")
    assert.equal(normalizeHandle("tiktok.com/@dances"), "dances")
  })
})
