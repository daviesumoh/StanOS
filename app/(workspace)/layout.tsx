import { cookies, headers } from "next/headers"
import type { Viewport } from "next"
import type { ReactNode } from "react"
import { Shell } from "@/components/ui/Shell"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#f7f6f2",
  colorScheme: "light",
}

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const path = (await headers()).get("x-pathname") || "/inbox"
  const { activity } = await loadSignedInActivity(path)
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false"
  return <Shell counts={activity.counts} defaultOpen={defaultOpen}>{children}</Shell>
}
