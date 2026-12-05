// Works out what an export is from its files and runs the matching parsers.

import { calendarContacts, parseIcs } from "./calendar.ts"
import { parseDiscord, parseSnapchat, parseTelegram, parseTikTok, parseWhatsApp, parseXArchive } from "./chat-exports.ts"
import { parseVcf } from "./contacts.ts"
import { parseLinkedIn } from "./linkedin.ts"
import { parseMbox } from "./mbox.ts"
import { parseFacebook, parseInstagram } from "./meta.ts"
import type { Contact, Files } from "./types.ts"
import { find } from "./util.ts"

export interface DetectOptions {
  selfEmails?: string[]
  selfName?: string
  /** The user's own handles ("linkedin:luke-b"), e.g. to tell their LinkedIn messages apart. */
  selfHandles?: { platform: string; handle: string }[]
  now?: Date
  defaultCountry?: string
}

export type Kind = "instagram" | "facebook" | "linkedin" | "contacts" | "calendar" | "mbox" | "x" | "tiktok" | "snapchat" | "telegram" | "whatsapp" | "discord"

export function detect(files: Files): Kind[] {
  const has = (re: RegExp) => files.list().some((p) => re.test(p))
  const kinds: Kind[] = []
  // Instagram and Facebook both have messages/inbox; Instagram has followers_and_following.
  if (has(/followers_and_following\//i)) kinds.push("instagram")
  else if (has(/friends\/(your_)?friends\.json$/i) || (has(/messages\/(inbox|e2ee_cutover)\//i) && has(/facebook|profile_information/i))) kinds.push("facebook")
  if (has(/(^|\/)connections\.csv$/i) || has(/(^|\/)messages\.csv$/i) && has(/linkedin|connections/i)) kinds.push("linkedin")
  if (has(/\.vcf$/i)) kinds.push("contacts")
  if (has(/\.ics$/i)) kinds.push("calendar")
  if (has(/\.mbox$/i)) kinds.push("mbox")
  if (has(/(^|\/)data\/(following|follower|account)\.js$/i) || has(/(^|\/)(following|account)\.js$/i)) kinds.push("x")
  if (has(/user_data(_tiktok)?\.json$/i)) kinds.push("tiktok")
  if (has(/(^|\/)friends\.json$/i) && has(/snap|chat_history\.json$/i)) kinds.push("snapchat")
  if (has(/(^|\/)result\.json$/i)) kinds.push("telegram")
  if (has(/whatsapp chat.*\.txt$|_chat\.txt$/i)) kinds.push("whatsapp")
  if (has(/messages\/index\.json$/i) && has(/channel\.json$/i)) kinds.push("discord")
  return kinds
}

export function parseAll(files: Files, o: DetectOptions = {}): { kinds: Kind[]; contacts: Contact[] } {
  const kinds = detect(files)
  const contacts: Contact[] = []
  for (const k of kinds) {
    if (k === "instagram") contacts.push(...parseInstagram(files, o.selfName))
    if (k === "facebook") contacts.push(...parseFacebook(files, o.selfName))
    if (k === "linkedin") {
      const me = o.selfHandles?.find((h) => h.platform === "linkedin")?.handle
      contacts.push(...parseLinkedIn(files, me ? `https://www.linkedin.com/in/${me}` : undefined))
    }
    if (k === "contacts") for (const p of find(files, ".vcf")) contacts.push(...parseVcf(files.read(p), o.defaultCountry))
    if (k === "calendar") for (const p of find(files, ".ics")) contacts.push(...calendarContacts(parseIcs(files.read(p)), { self: o.selfEmails ?? [], now: o.now }))
    if (k === "mbox") for (const p of find(files, ".mbox")) contacts.push(...parseMbox(files.read(p).split("\n"), o.selfEmails ?? []))
    if (k === "x") contacts.push(...parseXArchive(files))
    if (k === "tiktok") contacts.push(...parseTikTok(files))
    if (k === "snapchat") contacts.push(...parseSnapchat(files))
    if (k === "telegram") contacts.push(...parseTelegram(files, o.defaultCountry))
    if (k === "whatsapp") contacts.push(...parseWhatsApp(files, o.selfName))
    if (k === "discord") contacts.push(...parseDiscord(files))
  }
  return { kinds, contacts }
}
