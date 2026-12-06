import type { PublicUser } from "@/lib/auth/types"
import type { AccountRow } from "@/lib/db/memory"
import { formatPhone } from "@/lib/auth/validate"

export type ConnectAction =
  | { kind: "thread"; label: string; href: string }
  | { kind: "x"; label: string }
  | { kind: "upload"; label: string; source: "instagram" | "linkedin" | "contacts"; accept: string }
  | { kind: "store"; label: string; value: string }

export type ConnectRow = { group: string; name: string; detail: string; state: string; action: ConnectAction; disconnect: string | null }

export const READY_STATES = ["Account connected", "Connections imported", "Number saved", "Source added", "Store link saved"]

export function connectionRows(user: PublicUser, accounts: AccountRow[]): ConnectRow[] {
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
      detail: count !== null ? `${lead}${people(count)}` : `${lead}${benefit}`,
      state: authorized ? "Account connected" : count !== null ? "Connections imported" : handle ? "Profile added" : "Not added",
      action: provider === "x"
        ? { kind: "x", label: authorized ? "Reconnect" : "Connect" }
        : { kind: "upload", label: count !== null ? "Upload again" : "Upload", source: provider as "instagram" | "linkedin", accept: provider === "instagram" ? ".zip,.json" : ".zip,.csv" },
      disconnect: authorized || count !== null ? provider : null,
    }
  }
  const contacts = imported("contacts")
  const store = active.find((account) => account.provider === "stan")?.external_id
  return [
    { group: "Messaging", name: "iMessage", detail: phone || "Add the number StanOS should text", state: phone ? "Number saved" : "Not added", action: { kind: "thread", label: "Open thread", href: "/inbox?view=stan" }, disconnect: null },
    network("X", user.profile.socials.x, "x", "Find people and introduction routes on X."),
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
