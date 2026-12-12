import { authorizeUrl, xConfigured } from "@/lib/x/client"
import { xOn } from "@/lib/x/enabled"

export const dynamic = "force-dynamic"

/** /api/x/login?key=X_LOGIN_KEY: sends @StanOS to X to authorize the app. Protected, so nobody else can. */
export function GET(request: Request) {
  const key = new URL(request.url).searchParams.get("key")
  if (!process.env.X_LOGIN_KEY || key !== process.env.X_LOGIN_KEY) return new Response("Not allowed.", { status: 403 })
  if (!xOn()) return new Response("X is turned off.", { status: 404 })
  if (!xConfigured()) return new Response("X_CLIENT_ID and X_CLIENT_SECRET aren't set.", { status: 501 })
  return Response.redirect(authorizeUrl(), 302)
}
