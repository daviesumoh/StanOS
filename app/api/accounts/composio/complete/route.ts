import { cookies } from "next/headers"
import { COMPOSIO_CONNECT_COOKIE, completeComposioConnect } from "@/lib/account/composio-connect"
import { appUrl } from "@/lib/app-url"
import { getStore } from "@/lib/db/memory"

/** Composio's return after sign-in. A callback alone proves nothing: the account must be live. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const jar = await cookies()
  const toolkit = await completeComposioConnect(getStore(), params.get("state") ?? "", jar.get(COMPOSIO_CONNECT_COOKIE)?.value, new Date()).catch(() => null)
  jar.set(COMPOSIO_CONNECT_COOKIE, "", { path: "/api/accounts/composio", maxAge: 0 })
  if (toolkit) return Response.redirect(appUrl(`/connect?saved=${toolkit}`, request), 303)
  return Response.redirect(appUrl("/connect?error=That+connection+didn%27t+finish.+Try+again.", request), 303)
}
