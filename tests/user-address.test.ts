// The one string the app names a user by, and the users column it is stored in
// (lib/db/user-address.ts, supabase/migrations/20261206160000_user_identities.sql).
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { addressOf, userColumn } from "@/lib/db/user-address"

const TOKEN = "ab".repeat(16) // 32 hex characters, like the random token lib/cards/web.ts makes

describe("userColumn", () => {
  test("each kind of address goes in its own column", () => {
    assert.deepEqual(userColumn("+14165550101"), { column: "phone", value: "+14165550101" })
    assert.deepEqual(userColumn("Ava@iCloud.com"), { column: "imessage_email", value: "ava@icloud.com" })
    assert.deepEqual(userColumn("x:1234567890"), { column: "x_user_id", value: "1234567890" })
    assert.deepEqual(userColumn(`web:${TOKEN}`), { column: "web_token", value: TOKEN })
  })

  test("anything else has no column", () => {
    for (const bad of ["", "4165550101", "+0123", "x:", "x:abc", "web:short", `web:${TOKEN.toUpperCase()}`, "not an email", "a@b"]) {
      assert.equal(userColumn(bad), null, bad)
    }
  })
})

describe("addressOf", () => {
  const none = { phone: null, imessage_email: null, x_user_id: null, web_token: null }

  test("turns a row back into the app's string", () => {
    assert.equal(addressOf({ ...none, x_user_id: "1234567890" }), "x:1234567890")
    assert.equal(addressOf({ ...none, web_token: TOKEN }), `web:${TOKEN}`)
    assert.equal(addressOf({ ...none, imessage_email: "ava@icloud.com" }), "ava@icloud.com")
  })

  test("a phone wins when a user has several, since StanOS texts it", () => {
    assert.equal(addressOf({ ...none, phone: "+14165550101", x_user_id: "1" }), "+14165550101")
  })
})
