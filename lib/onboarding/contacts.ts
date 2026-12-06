// Phone contacts, by text: the user shares a contact card or their whole list (Contacts → Lists →
// hold "All Contacts" → Export) to StanOS in iMessage. Each contact becomes a tie with source
// "phone_contacts": StanOS knows they have each other's number. Matched to people already in the
// network by phone or email, never by name alone. "disconnect contacts" removes them.

import { parseVcf } from "@/lib/ingest/contacts"
import { saveContacts } from "@/lib/sync/google"

export const CONTACTS_HOW = "Want me to know who's in your phone? I'll use names and numbers only to spot people you already know, and I'll never text them.\n1. Open Contacts and tap Lists (top left)\n2. Press and hold All Contacts, then tap Export\n3. Send the file here\nText \"disconnect contacts\" anytime to remove them."
export const CONTACTS_ASK = /^\s*(add|import|share|send|sync|upload|connect)\s+(my\s+)?(phone\s+)?contacts\s*[.!?]?\s*$/i

const isVcard = (f: { url: string; mimeType: string | null }) => /vcard|x-vcard|directory/i.test(f.mimeType ?? "") || /\.vcf(\?|$)/i.test(f.url)

async function download(url: string): Promise<string | null> {
  const tries: Record<string, string>[] = [{}]
  if (process.env.LINQ_API_KEY) tries.push({ Authorization: `Bearer ${process.env.LINQ_API_KEY}` })
  for (const headers of tries) {
    try {
      const res = await fetch(url, { headers })
      if (res.ok) return await res.text()
    } catch { /* try the next way */ }
  }
  return null
}

/** Contact cards in a message → the user's ties. Null when the message has none. */
export async function importContactFiles(user: { id: string; phone: string }, files: { url: string; mimeType: string | null }[], fetchText = download): Promise<string | null> {
  const cards = files.filter(isVcard)
  if (!cards.length) return null
  let total = 0, failed = 0
  for (const f of cards) {
    const text = await fetchText(f.url)
    if (!text || !/BEGIN:VCARD/i.test(text)) { failed++; continue }
    const contacts = parseVcf(text).filter((c) => !c.phones.includes(user.phone))
    total += saveContacts(user.id, new Set(), contacts, "phone_contacts")
  }
  if (!total) return failed ? "I couldn't open that contact file. Try sending it again?" : "I didn't find any contacts in that."
  return `Saved ${total} contact${total === 1 ? "" : "s"}. I'll use them to spot who you already have a number for. Text "disconnect contacts" to remove them.`
}
