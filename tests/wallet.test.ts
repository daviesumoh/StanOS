// Wallet passes with throwaway keys: the Apple .pkpass is a signed zip with the card's QR, and
// the Google link is a JWT that verifies against the service account's public key.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createVerify, generateKeyPairSync } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"

process.env.STANOS_DEMO_TEAM = "luke=luke@example.com,rohan=+14165550002,davies=+14165550003"
delete process.env.STANOS_NETWORK

describe("wallet passes", () => {
  it("Apple: a signed .pkpass with the card's QR code", async () => {
    const dir = mkdtempSync(join(tmpdir(), "stanos-pass-"))
    try {
      const o = (args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "ignore" })
      // Throwaway signer and "WWDR" certificates: the signature is real, Wallet just wouldn't trust it.
      o(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "cert.pem", "-days", "1", "-subj", "/CN=StanOS test"])
      o(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "wkey.pem", "-out", "wwdr.pem", "-days", "1", "-subj", "/CN=WWDR test"])
      Object.assign(process.env, {
        APPLE_PASS_TYPE_ID: "pass.dev.stanos.card", APPLE_TEAM_ID: "TEAM123456",
        APPLE_PASS_CERT: readFileSync(join(dir, "cert.pem"), "utf8"), APPLE_PASS_KEY: readFileSync(join(dir, "key.pem"), "utf8"), APPLE_WWDR: readFileSync(join(dir, "wwdr.pem"), "utf8"),
      })
      const { network } = await import("@/lib/tools/network-data")
      const { findCard, plainCardCode, smsLink } = await import("@/lib/cards/cards")
      const { applePass, appleWalletOn } = await import("@/lib/cards/wallet")
      assert.ok(appleWalletOn())
      const luke = network.users.find((u) => u.phone === "luke@example.com")!
      const card = findCard(plainCardCode(luke.id))! // derived, no saved code needed
      const buf = await applePass(card)
      const zip = join(dir, "card.pkpass")
      writeFileSync(zip, buf)
      const files = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).split("\n").filter(Boolean)
      for (const f of ["pass.json", "manifest.json", "signature", "icon.png"]) assert.ok(files.includes(f), `${f} in ${files}`)
      const pass = JSON.parse(execFileSync("unzip", ["-p", zip, "pass.json"], { encoding: "utf8" }))
      assert.equal(pass.passTypeIdentifier, "pass.dev.stanos.card")
      assert.equal(pass.generic.primaryFields[0].value, "Luke")
      assert.equal(pass.barcodes[0].message, smsLink(card))
      assert.equal(pass.barcodes[0].format, "PKBarcodeFormatQR")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("Google: a Save to Google Wallet link whose JWT verifies", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    process.env.GOOGLE_WALLET_ISSUER_ID = "3388000000012345678"
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT = JSON.stringify({ client_email: "wallet@stanos.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) })
    const { network } = await import("@/lib/tools/network-data")
    const { findCard, plainCardCode, smsLink } = await import("@/lib/cards/cards")
    const { googleSaveUrl, googleWalletOn } = await import("@/lib/cards/wallet")
    assert.ok(googleWalletOn())
    const card = findCard(plainCardCode(network.users.find((u) => u.phone === "+14165550003")!.id))!
    const url = googleSaveUrl(card)
    assert.match(url, /^https:\/\/pay\.google\.com\/gp\/v\/save\/[\w-]+\.[\w-]+\.[\w-]+$/)
    const [h, p, s] = url.split("/save/")[1].split(".")
    const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"))
    assert.ok(ok)
    const claims = JSON.parse(Buffer.from(p.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString())
    const obj = claims.payload.genericObjects[0]
    assert.equal(claims.typ, "savetowallet")
    assert.equal(obj.header.defaultValue.value, "Davies")
    assert.equal(obj.barcode.value, smsLink(card))
    assert.equal(obj.classId, "3388000000012345678.stanos_card")
  })
})
