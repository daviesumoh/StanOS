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

describe("review fixes", () => {
  it("social links by site, any subdomain; the handle segment, not the last", async () => {
    const { normalizeHandle } = await import("@/lib/auth/validate")
    const cases: [string, string][] = [
      ["ca.linkedin.com/in/luke-blom", "luke-blom"], ["https://uk.linkedin.com/in/luke/details/experience", "luke"],
      ["m.twitter.com/luke", "luke"], ["mobile.twitter.com/luke", "luke"], ["x.com/luke/status/123", "luke"],
      ["vm.tiktok.com/ZMabc/", ""], ["linkedin.com", ""], ["instagram.com", ""], ["https://www.instagram.com/mike.jones/?igsh=abc", "mike.jones"],
      ["mike.jones", "mike.jones"], ["@luke_x", "luke_x"],
    ]
    for (const [input, want] of cases) assert.equal(normalizeHandle(input), want, input)
  })

  it("forwarded headers can't point redirects elsewhere or crash them", async () => {
    const { appOrigin } = await import("@/lib/app-url")
    delete process.env.STANOS_PUBLIC_URL
    const r = (h: Record<string, string>) => new Request("https://localhost:8080/x", { headers: h })
    assert.equal(appOrigin(r({ "x-forwarded-host": "a.com, b.com" })), "https://a.com")
    assert.equal(appOrigin(r({ "x-forwarded-host": "a.com", "x-forwarded-proto": "javascript" })), "https://a.com")
    assert.equal(appOrigin(r({ "x-forwarded-host": "evil.com/path?x" })), "https://localhost:8080")
  })
})

describe("second review", () => {
  it("usernames ending like a domain stay usernames; non-account paths give nothing", async () => {
    const { normalizeHandle } = await import("@/lib/auth/validate")
    for (const h of ["luke.tv", "name.io", "luke.app", "jo.uk", "@luke.com"]) assert.equal(normalizeHandle(h), h.replace(/^@/, ""), h)
    assert.equal(normalizeHandle("instagram.com/p/ABC"), "")
    assert.equal(normalizeHandle("https://x.com/intent/user?screen_name=luke"), "luke")
    assert.equal(normalizeHandle("x.com/%E0%A4%A"), "%E0%A4%A")
  })
  it("a non-ASCII admin key header is refused, not a crash", async () => {
    process.env.STANOS_ADMIN_KEY = "abcd"
    const { adminOk } = await import("@/lib/admin")
    assert.equal(adminOk(new Request("http://x", { headers: { "x-admin-key": "abcd" } })), true)
    assert.equal(adminOk(new Request("http://x", { headers: { "x-admin-key": "abé" } })), false)
  })
})
