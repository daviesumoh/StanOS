// StanOS's own contact card (vCard 3.0) with the logo as its photo, served at /stanos.vcf and sent
// once, on someone's first text: saved, StanOS's texts show its name and logo instead of a number.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { configuredLine } from "@/lib/linq/number"

const publicUrl = () => (process.env.STANOS_PUBLIC_URL || "https://stanos-production.up.railway.app").replace(/\/$/, "")
export const CONTACT_CARD_PATH = "/stanos.vcf"
export const contactCardUrl = () => `${publicUrl()}${CONTACT_CARD_PATH}`
export const CONTACT_CARD_TEXT = "Add my contact card so my texts show up as StanOS."

let photo: string | null | undefined
function logoBase64(): string | null {
  if (photo === undefined) {
    try { photo = readFileSync(join(process.cwd(), "public/brand/stanos-contact.jpg")).toString("base64") } catch { photo = null }
  }
  return photo
}

/** vCard lines are folded at 75 octets, continuation lines start with a space; CRLF endings. */
const fold = (line: string) => line.match(/.{1,74}/g)!.join("\r\n ")

export function contactCard(): string {
  const tel = configuredLine()
  const img = logoBase64()
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "N:;StanOS;;;",
    "FN:StanOS",
    "ORG:StanOS",
    `TEL;type=CELL;type=VOICE;type=pref:${tel}`,
    `URL:${publicUrl()}`,
    "NOTE:Text me who you want to meet. I find the friend who can introduce you.",
    ...(img ? [fold(`PHOTO;ENCODING=b;TYPE=JPEG:${img}`)] : []),
    "END:VCARD",
    "",
  ].join("\r\n")
}
