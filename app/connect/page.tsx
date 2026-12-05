import { ConnectView, type ConnectRow } from "@/components/ui/ConnectView"
import { Shell } from "@/components/ui/Shell"
import { loadSignedInActivity } from "@/lib/account/activity"
import { formatPhone, normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { user, activity } = await loadSignedInActivity("/connect")
  const saved = (await searchParams).saved
  return (
    <Shell counts={activity.counts}>
      <ConnectView accounts={rows(user)} saved={saved === "x" ? "X" : saved === "stan" ? "your Stan store" : saved === "export" ? "your export" : saved} />
    </Shell>
  )
}

function rows(user: Awaited<ReturnType<typeof loadSignedInActivity>>["user"]): ConnectRow[] {
  const socials = user.profile.socials
  const phone = formatPhone(user.profile.phone) || user.profile.phone
  const messaging = phone ? getStore().findUserByPhone(normalizePhone(phone) || phone) : null
  const linked = new Set(messaging ? getStore().listAccounts(messaging.id).map((account) => account.provider) : [])
  const network = (name: string, handle: string, provider: string, href: string): ConnectRow => {
    const on = Boolean(handle) || linked.has(provider)
    return {
      group: "Network",
      name,
      detail: handle ? `@${handle}` : on ? "Connected" : "Not connected",
      state: on ? "Connected" : "Not connected",
      action: on ? "Edit" : "Connect",
      href: on && handle && !linked.has(provider) ? "/onboarding" : href,
    }
  }
  return [
    {
      group: "Messaging",
      name: "iMessage",
      detail: phone ? `${phone} · on this account` : "Add the number StanOS should text",
      state: phone ? "On your account" : "Not added",
      action: "Open thread",
      href: "/inbox",
    },
    network("X", socials.x, "x", "/connect/x"),
    network("Instagram", socials.instagram, "instagram", "/connect/export"),
    network("LinkedIn", socials.linkedin, "linkedin", "/connect/export"),
    {
      group: "Network",
      name: "Contacts",
      detail: "Phone numbers, so StanOS can text people you already know.",
      state: "Not connected",
      action: "Upload",
      href: "/connect/export",
    },
    {
      group: "Store",
      name: "Stan store",
      detail: "Offerings StanOS can name in a collab ask.",
      state: linked.has("stan") ? "Connected" : "Not connected",
      action: linked.has("stan") ? "Edit" : "Paste link",
      href: "/connect/stan",
    },
  ]
}
