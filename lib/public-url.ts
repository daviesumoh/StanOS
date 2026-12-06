/** Browser-facing URLs must use the public origin, never Next's internal listener. */
export function publicOrigin(requestUrl: string): string {
  const configured = process.env.STANOS_PUBLIC_URL?.trim()
  const production = process.env.NODE_ENV === "production"
  if (!configured && production) throw new Error("STANOS_PUBLIC_URL is required in production")
  const url = new URL(configured || requestUrl)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (configured && (url.pathname !== "/" || url.search || url.hash))) {
    throw new Error("STANOS_PUBLIC_URL must be an HTTP(S) origin without a path, query, or credentials")
  }
  const host = url.hostname.toLowerCase()
  if (production && (url.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost") ||
      host === "[::1]" || host === "0.0.0.0" || host.startsWith("127.") || host.endsWith(".internal"))) {
    throw new Error("STANOS_PUBLIC_URL must be a public HTTPS origin in production")
  }
  return url.origin
}

export function publicAppUrl(path: string, requestUrl: string): URL {
  const origin = publicOrigin(requestUrl)
  const url = new URL(path, origin)
  if (url.origin !== origin) throw new Error("App redirects must stay on the public origin")
  return url
}
