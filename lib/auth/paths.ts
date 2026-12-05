const GATED = ["/inbox", "/people", "/graph", "/connect"]

export function isGatedPath(pathname: string) {
  return GATED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/** Only in-app paths. Drops queries so a `next` value cannot leave the site. */
export function safeNext(value: string | null | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/inbox"
  const path = value.split("?")[0] ?? ""
  if (path === "/inbox" || path === "/onboarding" || isGatedPath(path)) return path
  return "/inbox"
}

export function gateCopy(pathname: string) {
  if (pathname.startsWith("/inbox")) return "Your inbox opens after you log in."
  if (pathname.startsWith("/graph")) return "Your graph opens after you log in."
  if (pathname.startsWith("/people")) return "People opens after you log in."
  if (pathname.startsWith("/connect")) return "Connect opens after you log in."
  return "Log in to pick up where you left off."
}

export function destinationLabel(pathname: string) {
  if (pathname.startsWith("/graph")) return "Open graph"
  if (pathname.startsWith("/people")) return "Open People"
  if (pathname.startsWith("/connect")) return "Open Connect"
  return "Open inbox"
}
