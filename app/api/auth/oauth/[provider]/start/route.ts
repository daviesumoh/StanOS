import { cookies } from "next/headers"
import { appOrigin, appUrl } from "@/lib/app-url"
import { isProvider, providerOn, startOAuth } from "@/lib/auth/oauth"

export const dynamic = "force-dynamic"
const COOKIE = "stanos_oauth"

/** "Continue with …": to the provider, remembering state, PKCE verifier and where to go after. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  if (!isProvider(provider) || !providerOn(provider)) return Response.redirect(appUrl("/login?error=That+sign-in+isn%27t+available.", request), 303)
  const next = new URL(request.url).searchParams.get("next") ?? "/inbox"
  const s = startOAuth(provider, appOrigin(request))
  const jar = await cookies()
  jar.set(COOKIE, JSON.stringify({ p: provider, state: s.state, v: s.verifier, next: next.startsWith("/") && !next.startsWith("//") ? next : "/inbox" }), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/oauth", maxAge: 600,
  })
  return Response.redirect(s.url, 303)
}
