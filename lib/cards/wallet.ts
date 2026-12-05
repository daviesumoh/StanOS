// Wallet passes for StanOS cards: your card in Apple Wallet or Google Wallet, with the same QR
// code as the card page (it opens iMessage to StanOS with the card's code typed in).
//
// Apple: a signed .pkpass (passkit-generator). Needs an Apple Developer account's Pass Type ID
// certificate: APPLE_PASS_TYPE_ID, APPLE_TEAM_ID, APPLE_PASS_CERT and APPLE_PASS_KEY (PEM),
// APPLE_PASS_KEY_PASSPHRASE if the key has one, and APPLE_WWDR (Apple's WWDR G4 certificate, PEM).
// Google: a "Save to Google Wallet" link, a JWT signed by a service account with the Wallet API:
// GOOGLE_WALLET_ISSUER_ID and GOOGLE_WALLET_SERVICE_ACCOUNT (the key file's JSON).
// Each is off until its settings are present; PEMs may use literal "\n".

import { createSign } from "node:crypto"
import { deflateSync } from "node:zlib"
import { PKPass } from "passkit-generator"
import { cardOwner, joinUrl, publicUrl, type Card } from "./cards"

const env = (k: string) => (process.env[k] ?? "").replace(/\\n/g, "\n").trim()

export const appleWalletOn = () => ["APPLE_PASS_TYPE_ID", "APPLE_TEAM_ID", "APPLE_PASS_CERT", "APPLE_PASS_KEY", "APPLE_WWDR"].every((k) => env(k))
export const googleWalletOn = () => Boolean(env("GOOGLE_WALLET_ISSUER_ID") && env("GOOGLE_WALLET_SERVICE_ACCOUNT"))

// ---- A plain square PNG for the pass's icon and logo (Apple requires icon.png). No image library.
function crc32(buf: Buffer): number {
  let c = ~0
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) }
  return ~c >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
export function squarePng(size: number, [r, g, b]: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2 // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).map((_, i) => [r, g, b][i % 3])])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
}

const BLUE: [number, number, number] = [10, 132, 255]

/** The card as a signed Apple Wallet pass (.pkpass bytes). */
export async function applePass(card: Card): Promise<Buffer> {
  const owner = cardOwner(card)
  const name = owner?.name ?? "A friend"
  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: env("APPLE_PASS_TYPE_ID"),
    teamIdentifier: env("APPLE_TEAM_ID"),
    organizationName: "StanOS",
    description: `${name}'s StanOS card`,
    serialNumber: card.code,
    backgroundColor: "rgb(17,17,17)",
    foregroundColor: "rgb(255,255,255)",
    labelColor: "rgb(161,161,170)",
    logoText: "StanOS",
    generic: {
      primaryFields: [{ key: "name", label: "STANOS CARD", value: name }],
      secondaryFields: owner?.bio ? [{ key: "about", label: "ABOUT", value: owner.bio }] : [],
      auxiliaryFields: [{ key: "code", label: "CODE", value: card.code }],
      backFields: [
        { key: "how", label: "How it works", value: card.introTo ? `Scan with your camera to text StanOS. ${name.split(/\s+/)[0]} wants to introduce you to someone, and StanOS sets up the chat.` : `Scan with your camera to text StanOS, and it sets up a chat with ${name.split(/\s+/)[0]}.` },
        { key: "link", label: "Card", value: `${publicUrl()}/c/${card.code}` },
      ],
    },
  }
  const pass = new PKPass(
    {
      "pass.json": Buffer.from(JSON.stringify(passJson)),
      "icon.png": squarePng(29, BLUE), "icon@2x.png": squarePng(58, BLUE), "icon@3x.png": squarePng(87, BLUE),
      "logo.png": squarePng(50, BLUE), "logo@2x.png": squarePng(100, BLUE),
    },
    { wwdr: env("APPLE_WWDR"), signerCert: env("APPLE_PASS_CERT"), signerKey: env("APPLE_PASS_KEY"), signerKeyPassphrase: env("APPLE_PASS_KEY_PASSPHRASE") || undefined },
  )
  pass.setBarcodes({ format: "PKBarcodeFormatQR", message: joinUrl(card), messageEncoding: "iso-8859-1", altText: card.code })
  return pass.getAsBuffer()
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")

/** A "Save to Google Wallet" link for the card (a signed JWT carrying the pass). */
export function googleSaveUrl(card: Card): string {
  // Raw, not env(): JSON already escapes the key's newlines.
  const sa = JSON.parse((process.env.GOOGLE_WALLET_SERVICE_ACCOUNT ?? "").trim()) as { client_email: string; private_key: string }
  const issuer = env("GOOGLE_WALLET_ISSUER_ID")
  const owner = cardOwner(card)
  const name = owner?.name ?? "A friend"
  const classId = `${issuer}.stanos_card`
  const t = (value: string) => ({ defaultValue: { language: "en-US", value } })
  const claims = {
    iss: sa.client_email,
    aud: "google",
    typ: "savetowallet",
    origins: [publicUrl()],
    payload: {
      genericClasses: [{ id: classId }],
      genericObjects: [{
        id: `${issuer}.card_${card.code}`,
        classId,
        state: "ACTIVE",
        cardTitle: t("StanOS card"),
        header: t(name),
        ...(owner?.bio ? { subheader: t(owner.bio) } : {}),
        barcode: { type: "QR_CODE", value: joinUrl(card), alternateText: card.code },
        hexBackgroundColor: "#111111",
        textModulesData: [{ id: "how", header: "How it works", body: "Scan with your camera to text StanOS, and it sets up the chat." }],
        linksModuleData: { uris: [{ uri: `${publicUrl()}/c/${card.code}`, description: "Open the card" }] },
      }],
    },
  }
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key)
  return `https://pay.google.com/gp/v/save/${unsigned}.${b64url(sig)}`
}
