// The site's public address for redirects and callbacks. Behind Railway's proxy, request.url is
// the container's own address (https://localhost:8080), so a redirect built from it sends people
// to a dead page. STANOS_PUBLIC_URL wins; else the proxy's forwarded host; else request.url.

export function appOrigin(request?: Request): string {
  const env = process.env.STANOS_PUBLIC_URL?.trim()
  if (env) return env.replace(/\/$/, "")
  const host = request?.headers.get("x-forwarded-host") ?? request?.headers.get("host") ?? ""
  if (host && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/.test(host)) {
    const proto = request?.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https"
    return `${proto}://${host}`
  }
  return request ? new URL(request.url).origin : "https://stanos-production.up.railway.app"
}

/** An absolute URL on this site for a path like "/connect/x?error=…". */
export const appUrl = (path: string, request?: Request) => new URL(path, appOrigin(request) + "/")
