import { cookies } from "next/headers"
import { completeXConnect, X_CONNECT_COOKIE } from "@/lib/account/x-connect"
import { getStore } from "@/lib/db/memory"

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const jar = await cookies()
  try {
    const connected = await completeXConnect(getStore(), params.get("state") ?? "", jar.get(X_CONNECT_COOKIE)?.value, params.get("connected_account_id"))
    if (connected) {
      jar.set(X_CONNECT_COOKIE, "", { path: "/api/accounts/x", maxAge: 0 })
      return Response.redirect(new URL("/connect?saved=x", request.url), 303)
    }
  } catch { /* A callback isn't evidence of a working connection. */ }
  return Response.redirect(new URL("/connect/x?error=The+connection+was+not+completed.+Please+try+again.", request.url), 303)
}
