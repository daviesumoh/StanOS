// The site's public address for redirects and callbacks. Behind Railway's proxy, request.url is
// the container's own address (https://localhost:8080), so a redirect built from it sends people
// to a dead page. Production requires STANOS_PUBLIC_URL; local development can use
// the proxy's forwarded host or request.url.

import { publicAppUrl, publicOrigin } from "@/lib/public-url"

export function appOrigin(request?: Request): string {
  const env = process.env.STANOS_PUBLIC_URL?.trim()
  if (env || process.env.NODE_ENV === "production") return publicOrigin(request?.url ?? "https://stanos-production.up.railway.app")
  const host = (request?.headers.get("x-forwarded-host") ?? request?.headers.get("host") ?? "").split(",")[0].trim().toLowerCase()
  if (/^[a-z0-9.-]+(:\d{1,5})?$/.test(host) && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/.test(host)) {
    const p = request?.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
    return `${p === "http" ? "http" : "https"}://${host}`
  }
  return request ? new URL(request.url).origin : "https://stanos-production.up.railway.app"
}

/** An absolute URL on this site for a path like "/connect/x?error=…". */
export const appUrl = (path: string, request?: Request) => publicAppUrl(path, appOrigin(request))
