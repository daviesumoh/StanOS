import { xOn } from "@/lib/x/enabled"
import type { PublicUser } from "@/lib/auth/types"
import type { AccountRow } from "@/lib/db/memory"
import { formatPhone } from "@/lib/auth/validate"
import { HACKATHON_OVER, paidIngestOn } from "@/lib/paid"

export type ConnectAction =
  | { kind: "thread"; label: string; href: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "post"; label: string; action: string; fields: Record<string, string> }
  | { kind: "x"; label: string }
  | { kind: "upload"; label: string; source: "instagram" | "linkedin" | "contacts"; accept: string }
  | { kind: "store"; label: string; value: string }
  | { kind: "off"; label: string }

export type ConnectRow = { group: string; name: string; detail: string; state: string; action: ConnectAction; disconnect: string | null }

export const READY_STATES = ["Account connected", "Connections imported", "Number saved", "Source added", "Store link saved", "Connected"]

/** A calendar, inbox, or imported network. A saved phone or store link is not a network yet. */
const NETWORK_STATES = new Set(["Account connected", "Connections imported", "Source added", "Connected"])

export function hasConnectedNetwork(rows: ConnectRow[]) {
  return rows.some((row) => row.group !== "Messaging" && row.group !== "Store" && NETWORK_STATES.has(row.state))
}

export function connectedSourceNames(rows: ConnectRow[]) {
  return rows.filter((row) => row.group !== "Messaging" && row.group !== "Store" && NETWORK_STATES.has(row.state)).map((row) => row.name)
}

export function connectionRows(user: PublicUser, accounts: AccountRow[], xSync?: { state: string; message: string }): ConnectRow[] {
  const active = accounts.filter((account) => account.status === "active")
  const linked = new Set(active.map((account) => account.provider))
  const imported = (kind: string) => {
    const row = active.find((account) => account.provider === `import:${kind}`)
    return row ? Number(row.external_id) || 0 : null
  }
  const people = (n: number, noun = "people") => `${n.toLocaleString("en-US")} ${n === 1 && noun === "people" ? "person" : noun} imported`
  const phone = formatPhone(user.profile.phone) || user.profile.phone
  const network = (name: string, handle: string, provider: string, benefit: string): ConnectRow => {
    const authorized = provider === "x" && linked.has(provider)
    const count = provider === "x" ? null : imported(provider)
    const lead = handle ? `@${handle} · ` : ""
    return {
      group: "Network", name,
      detail: authorized && xSync ? xSync.message : count !== null ? `${lead}${people(count)}` : `${lead}${benefit}`,
      state: authorized ? "Account connected" : count !== null ? "Connections imported" : handle ? "Profile added" : "Not added",
      action: provider === "x"
        ? { kind: "x", label: authorized ? "Reconnect" : "Connect" }
        : { kind: "upload", label: count !== null ? "Upload again" : "Upload", source: provider as "instagram" | "linkedin", accept: provider === "instagram" ? ".zip,.json" : ".zip,.csv" },
      disconnect: authorized || count !== null ? provider : null,
    }
  }
  // Calendars and email (Composio): each connected account is its own row ("gmail:<id>").
  const count = (p: string) => new Set(active.filter((a) => a.provider === p || a.provider.startsWith(`${p}:`)).map((a) => a.external_id)).size
  const composio = (name: string, toolkit: string, provider: string, benefit: string): ConnectRow => {
    const n = count(provider)
    const form = { action: "/api/accounts/composio/connect", fields: { toolkit } }
    return {
      group: "Calendars", name,
      detail: n ? `${n} ${n === 1 ? "account" : "accounts"} connected · ${benefit}` : benefit,
      state: n ? "Connected" : "Not added", action: { kind: "post", label: n ? "Add another" : "Connect", ...form }, disconnect: null,
      ...(paidIngestOn() ? {} : { detail: HACKATHON_OVER, state: "Turned off", action: { kind: "off", label: "Turned off" } as const }),
    }
  }
  const icsCount = active.filter((a) => a.provider.startsWith("ics:")).length
  const calendars: ConnectRow[] = [
    composio("Gmail", "gmail", "gmail", "Who you email (names and dates only, never what you wrote)."),
    composio("Google Calendar", "googlecalendar", "google_calendar", "Who you meet, and events coming up. Every calendar you show in Google Calendar."),
    composio("Outlook", "outlook", "outlook", "Outlook mail and calendar: who you email and meet."),
    {
      group: "Calendars", name: "Apple Calendar",
      detail: icsCount ? `${icsCount} ${icsCount === 1 ? "calendar" : "calendars"} added · Upcoming events and who's in them.` : "Add an iCloud calendar by its public link.",
      state: icsCount ? "Connected" : "Not added", action: { kind: "link", label: icsCount ? "Add another" : "Add", href: "/connect/apple" }, disconnect: null,
    },
  ]
  const contacts = imported("contacts")
  const store = active.find((account) => account.provider === "stan")?.external_id
  return [
    ...calendars,
    { group: "Messaging", name: "iMessage", detail: phone || "Add the number Moot should text", state: phone ? "Number saved" : "Not added", action: { kind: "thread", label: "Open thread", href: "/inbox?view=stan" }, disconnect: null },
    xOn() ? network("X", user.profile.socials.x, "x", "Find people and introduction routes on X.")
      : { group: "Network", name: "X", detail: HACKATHON_OVER, state: "Not added", action: { kind: "off", label: "Turned off" }, disconnect: null },
    network("Instagram", user.profile.socials.instagram, "instagram", "Import who you follow to find introduction routes."),
    network("LinkedIn", user.profile.socials.linkedin, "linkedin", "Import your professional connections."),
    {
      group: "Network", name: "Contacts",
      detail: contacts !== null ? people(contacts, "contacts") : "Add people you already know, with their numbers.",
      state: contacts !== null || linked.has("contacts") ? "Source added" : "Not added",
      action: { kind: "upload", label: contacts !== null || linked.has("contacts") ? "Upload again" : "Upload", source: "contacts", accept: ".vcf,.zip" },
      disconnect: contacts !== null || linked.has("contacts") ? "contacts" : null,
    },
    {
      group: "Store", name: "Stan store",
      detail: store ? `${store.replace(/^https?:\/\//, "")} · Used in collaboration requests.` : "Use your offerings in collaboration requests.",
      state: store ? "Store link saved" : "Not added",
      action: { kind: "store", label: store ? "Edit link" : "Add link", value: store ?? "" },
      disconnect: store ? "stan" : null,
    },
  ]
}
