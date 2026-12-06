const GATED = ["/network", "/inbox", "/people", "/graph", "/connect", "/you"]
const HOME = "/inbox"

export function isGatedPath(pathname: string) {
  return GATED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/** Only in-app paths. Drops queries so a `next` value cannot leave the site. */
export function safeNext(value: string | null | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return HOME
  const path = value.split("?")[0] ?? ""
  if (path === "/inbox" || path === "/onboarding" || isGatedPath(path)) return path
  return HOME
}

export function gateCopy(pathname: string) {
  if (pathname.startsWith("/network")) return "Your network opens after you log in."
  if (pathname.startsWith("/inbox")) return "Your inbox opens after you log in."
  if (pathname.startsWith("/graph")) return "Your graph opens after you log in."
  if (pathname.startsWith("/people")) return "People opens after you log in."
  if (pathname.startsWith("/connect")) return "Connect opens after you log in."
  if (pathname.startsWith("/you")) return "Log in to edit what StanOS says about you."
  return "Log in to pick up where you left off."
}

export function destinationLabel(pathname: string) {
  if (pathname.startsWith("/network")) return "Open network"
  if (pathname.startsWith("/graph")) return "Open graph"
  if (pathname.startsWith("/people")) return "Open People"
  if (pathname.startsWith("/connect")) return "Open Connect"
  if (pathname.startsWith("/you")) return "Open About you"
  return "Open inbox"
}
