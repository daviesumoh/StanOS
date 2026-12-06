/**
 * Login and sign-up set a session cookie, so another site must not be able to post them (login
 * CSRF). A cross-site page can only send a "simple" body (form or text/plain) without a CORS
 * preflight, so a JSON content type proves the request came from a page allowed to send it; a
 * same-origin Origin header is accepted too.
 */
export function crossSiteProblem(request: Request): Response | null {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
  if (type === "application/json") return null
  const origin = request.headers.get("origin")
  const host = request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host")
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return null
    } catch {
      // not a URL: refused below
    }
  }
  return Response.json({ error: "Send the form as JSON." }, { status: 415 })
}
