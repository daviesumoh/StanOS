const YES = new Set(["yes", "y", "yeah", "sure", "👍"])
const NO = new Set(["no", "n", "nah", "pass"])

export function shortReply(text: string): "yes" | "no" | null {
  const token = text.trim().toLowerCase()
  if (YES.has(token)) return "yes"
  if (NO.has(token)) return "no"
  return null
}

export function parseHandles(text: string): { instagram: string; x: string } | null {
  const found = [...text.matchAll(/@([a-z0-9._]+)/gi)].map((match) => match[1].toLowerCase())
  if (found.length < 2) return null
  return { instagram: found[0], x: found[1] }
}
