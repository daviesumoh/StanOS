// Revising an ask from the user's feedback, before anything is sent.
//
// reviseDraft() takes the current draft and the user's message and returns the new draft, or
// null if it can't tell what to change. An LLM reviser can be passed in (same signature); the
// rules below handle the common edits without one and are the fallback if it fails.
// Every result goes through finish(): one line, no control characters, capped, and ending in a
// question so the friend knows what to answer.

export type ReviseInput = {
  draft: string
  feedback: string
  requester: string // first name, used when adding the user's own words
  recipient: string // first name of who gets the ask
}
export type Reviser = (input: ReviseInput) => Promise<string | null>

const MAX = 480

/** Words that mean "send it as is". */
export function isSend(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?,\s]+$/g, "")
  return ["send", "send it", "yes", "y", "yeah", "yep", "sure", "ok", "okay", "ok send", "looks good", "lgtm", "perfect", "good", "go", "👍"].includes(t)
}

/** Words that mean "don't send this one". */
export function isCancel(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?,\s]+$/g, "")
  return ["cancel", "no", "nah", "nope", "don't send", "dont send", "never mind", "nevermind", "stop", "skip"].includes(t)
}

function sentences(s: string): string[] {
  const parts = s.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)?.map((x) => x.trim()).filter(Boolean) ?? [s]
  // "Up for it? YES or NO." is one closing question, not two sentences.
  if (parts.length > 1 && /^YES or NO\.?$/i.test(parts.at(-1) ?? "")) parts.splice(-2, 2, `${parts.at(-2)} ${parts.at(-1)}`)
  return parts
}

const CLOSING = "Up for it? YES or NO."

/** One line, ends in a real question (a "?" optionally followed by "YES or NO."), at most MAX characters. */
export function finish(text: string): string {
  let t = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
  const hasQuestion = /\?\s*(YES or NO\.?)?$/i.test(t)
  const ending = hasQuestion ? "" : ` ${CLOSING}`
  // Strip a dangling "YES or NO." that has no question in front of it before adding ours.
  if (!hasQuestion) t = t.replace(/\s*YES or NO\.?$/i, "").replace(/[.!]*$/, ".")
  const room = MAX - ending.length
  if (t.length > room) t = t.slice(0, room - 1).replace(/\s+\S*$/, "") + "…"
  return `${t}${ending}`
}

const strip = (s: string) => s.trim().replace(/^["'“”]+|["'“”]+$/g, "").trim()
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Rule-based edits for the common kinds of feedback. */
export function reviseByRules({ draft, feedback, requester, recipient }: ReviseInput): string | null {
  // Polite wrappers don't change the edit: "can you add…", "please make it shorter".
  const raw = feedback.trim()
  const f = raw.replace(/^(?:(?:can|could|would) you\s+|(?:please|pls|plz)\s+)+/i, "").replace(/[?]+$/, "").trim()
  const lower = f.toLowerCase()
  const parts = sentences(draft)
  const question = parts.at(-1) ?? ""

  // A whole replacement: quoted, or reads like a message to the recipient.
  // Whole replacements use the text exactly as written.
  const quoted = raw.match(/^["“]([\s\S]+)["”]$/)
  if (quoted) return finish(quoted[1])
  if (/^(send|use|make it|change it to|say)\s*:/i.test(raw)) return finish(raw.replace(/^[^:]+:\s*/, ""))
  if (new RegExp(`^(hey|hi|hello|yo)\\b[^.!?]{0,20}\\b${recipient}\\b`, "i").test(raw) && raw.length > 30) return finish(raw)

  // Shorter: keep the opening ask and the question.
  if (/\b(shorter|too long|shorten|trim|cut it down|less wordy|more concise)\b/.test(lower)) {
    if (parts.length <= 2) return finish(draft)
    return finish(`${parts[0]} ${question}`)
  }

  // Warmer / more casual.
  if (/\b(casual|less formal|friendlier|warmer|chill|more relaxed)\b/.test(lower)) {
    const body = parts.slice(0, -1).join(" ").replace(/^Hey (\w+),/, "Hey $1!").replace(/would carry weight/, "would mean a lot")
    return finish(`${body} Would you be down? YES or NO.`)
  }

  // More formal.
  if (/\b(formal|professional)\b/.test(lower)) {
    const body = parts.slice(0, -1).join(" ").replace(/^Hey (\w+)[,!]/, "Hi $1,")
    return finish(`${body} Would you be open to making the introduction? YES or NO.`)
  }

  // Remove something: "don't mention the workshop", "remove the part about X", "without X".
  const remove = lower.match(/\b(?:don'?t mention|do not mention|remove|take out|drop|without|no mention of)\s+(?:the\s+)?(?:part about\s+|bit about\s+)?(.+)$/)
  if (remove) {
    const what = remove[1].replace(/[.!?]+$/, "").trim()
    const kept = parts.slice(0, -1).filter((s) => !s.toLowerCase().includes(what))
    const inFirst = parts[0].toLowerCase().includes(what)
    if (inFirst) {
      // The topic is inside the opening sentence ("…about a collab around the Workshop."): cut the clause.
      const first = parts[0].replace(new RegExp(`\\s*(around|about|with|for)\\s+(the\\s+)?${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i"), "")
      return finish([first, ...parts.slice(1, -1).filter((s) => !s.toLowerCase().includes(what)), question].join(" "))
    }
    const inQuestion = question.toLowerCase().includes(what)
    if (kept.length === parts.length - 1 && !inQuestion) return null // nothing matched
    return finish([...kept, inQuestion ? CLOSING : question].join(" "))
  }

  // Add something: "mention I run the Brand Deals Workshop", "add that I'm free Saturday", "tell her …".
  const add = f.match(/^(?:also\s+)?(?:mention|add|include|say|tell (?:him|her|them|\w+))\s+(?:that\s+)?(.+)$/i)
  if (add) {
    let said = strip(add[1]).replace(/[.!]+$/, "")
    // First person from the user becomes their words, attributed: "I run X" -> "Alex says: I run X."
    said = /^(i|i'm|i've|i'd|my|we|we're|our)\b/i.test(said) ? `${requester} says: ${cap(said)}.` : `${cap(said)}.`
    return finish([...parts.slice(0, -1), said, question].join(" "))
  }

  return null
}

/** LLM first if given, rules as the fallback; null if neither can tell what to change. */
export async function reviseDraft(input: ReviseInput, llm?: Reviser): Promise<string | null> {
  if (llm) {
    try {
      const out = await llm(input)
      if (out && out.trim()) return finish(out)
    } catch {
      // fall through to rules
    }
  }
  return reviseByRules(input)
}
