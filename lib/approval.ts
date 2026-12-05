const YES = new Set(["yes", "y", "yeah", "yep", "yup", "sure", "👍", "yes please", "sure thing", "happy to", "of course", "for sure"])
const NO = new Set(["no", "n", "nah", "nope", "pass", "no thanks", "no thank you", "not interested", "not now", "i'll pass", "ill pass", "no thx"])

export function shortReply(text: string): "yes" | "no" | null {
  // People punctuate: "sure!", "yes.", "YES!!" are still a yes.
  const token = text.trim().toLowerCase().replace(/^[\s"'“”]+|[\s.!?,"'“”]+$/g, "")
  if (YES.has(token)) return "yes"
  if (NO.has(token)) return "no"
  return null
}

export function parseHandles(text: string): { instagram: string; x: string } | null {
  const found = [...text.matchAll(/@([a-z0-9._]+)/gi)].map((match) => match[1].toLowerCase())
  if (found.length < 2) return null
  return { instagram: found[0], x: found[1] }
}
