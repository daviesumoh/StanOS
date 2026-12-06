import { NextResponse, type NextRequest } from "next/server"
import { isGatedPath, safeNext } from "@/lib/auth/paths"
import { SESSION_COOKIE, openSession, sessionSecret } from "@/lib/auth/session"
import { publicAppUrl, publicOrigin } from "@/lib/public-url"

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  // Canonicalize before login/connect so host-only session and OAuth cookies agree.
  // Host is used only for comparison; the redirect target always comes from config.
  if (process.env.NODE_ENV === "production") {
    const origin = publicOrigin(request.url)
    if (request.headers.get("host") !== new URL(origin).host) {
      return NextResponse.redirect(publicAppUrl(`${pathname}${request.nextUrl.search}`, request.url))
    }
  }
  const secret = sessionSecret()
  const token = request.cookies.get(SESSION_COOKIE)?.value
  const session = secret && token ? await openSession(token, secret) : null
  const next = safeNext(request.nextUrl.searchParams.get("next") ?? pathname)

  if (isGatedPath(pathname) && !session) {
    return redirect(request, "/login", next)
  }
  if (isGatedPath(pathname) && session && !session.onboarded) {
    return redirect(request, "/onboarding", next)
  }
  if (pathname === "/onboarding" && !session) {
    return redirect(request, "/signup", next === "/onboarding" ? "/inbox" : next)
  }
  if ((pathname === "/login" || pathname === "/signup") && session?.onboarded) {
    return redirect(request, safeNext(request.nextUrl.searchParams.get("next")), null)
  }
  if ((pathname === "/login" || pathname === "/signup") && session && !session.onboarded) {
    return redirect(request, "/onboarding", safeNext(request.nextUrl.searchParams.get("next")))
  }
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-pathname", `${pathname}${request.nextUrl.search}`)
  return NextResponse.next({ request: { headers: requestHeaders } })
}

function redirect(request: NextRequest, pathname: string, next: string | null) {
  const url = publicAppUrl(pathname, request.url)
  url.search = next && next !== pathname ? `?next=${encodeURIComponent(next)}` : ""
  return NextResponse.redirect(url)
}

export const config = {
  matcher: ["/network", "/network/:path*", "/inbox/:path*", "/people/:path*", "/graph/:path*", "/connect/:path*", "/you", "/onboarding", "/login", "/signup"],
}
