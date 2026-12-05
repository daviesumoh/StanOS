export const SOCIAL_ASK =
  "Send whichever you want to connect: LinkedIn, X, Instagram, or TikTok. A handle is enough, like @name. Text skip if you'd rather do this later."

const GREETING = /^(hi|hey|hello|yo|sup|hiya|start|help)[.!?\s]*$/i
const SKIP = /^(skip|none|later|not now|no thanks|no)[.!?\s]*$/i

export type SignupHandle = { platform: "instagram" | "x" | "linkedin" | "tiktok"; handle: string }

export type SignupState = {
  name: string | null
  email: string | null
  hasPassword: boolean
  handles: SignupHandle[]
  socialsSkipped?: boolean
}

export type SignupAdvance =
  | { done: true }
  | {
      done: false
      reply: string
      name?: string
      email?: string
      password?: string
      handles?: SignupHandle[]
      socialsSkipped?: boolean
    }

/** Same account order on every surface. Text already has the phone, so it asks for the rest. */
export function continueSignup(state: SignupState, text: string): SignupAdvance {
  if (state.handles.length > 0 || state.socialsSkipped) return { done: true }

  const message = text.trim()
  // A name we already have (a card or a text) plus two handles is the social step, not a new account form.
  if (state.name && !state.hasPassword) {
    const early = parseSocials(message)
    if (early.some((item) => item.platform === "instagram") && early.some((item) => item.platform === "x")) {
      return { done: false, reply: "On it.", handles: early }
    }
  }
  if (!state.name) {
    if (!isName(message)) return { done: false, reply: "What's your name?" }
    return { done: false, reply: "What's your email?", name: cleanName(message) }
  }
  if (!state.email) {
    const email = message.toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { done: false, reply: "What's your email?" }
    return { done: false, reply: "Set a password for this account. Use at least 8 characters.", email }
  }
  if (!state.hasPassword) {
    if (message.length < 8) return { done: false, reply: "Use at least 8 characters for the password." }
    return { done: false, reply: SOCIAL_ASK, password: message }
  }

  if (SKIP.test(message)) {
    return { done: false, reply: "You're set. Text me who you want to meet.", socialsSkipped: true }
  }
  const handles = parseSocials(message)
  if (!handles.length) return { done: false, reply: SOCIAL_ASK }
  return { done: false, reply: "On it.", handles }
}

function isName(value: string) {
  if (!value || GREETING.test(value) || value.includes("@")) return false
  return /^[\p{L}][\p{L} .'-]{0,78}$/u.test(value)
}

function cleanName(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

export function parseSocials(text: string): SignupHandle[] {
  const found: SignupHandle[] = []
  const labeled =
    /\b(instagram|ig|linkedin|tiktok|twitter|x)\b[^@\n]{0,24}@([a-z0-9._-]+)/gi
  for (const match of text.matchAll(labeled)) {
    const handle = match[2]?.toLowerCase()
    const platform = platformOf(match[1] ?? "")
    if (handle && platform) found.push({ platform, handle })
  }
  if (found.length) return dedupe(found)
  const bare = [...text.matchAll(/@([a-z0-9._-]+)/gi)].map((match) => match[1]?.toLowerCase()).filter(Boolean) as string[]
  if (bare[0]) found.push({ platform: "instagram", handle: bare[0] })
  if (bare[1]) found.push({ platform: "x", handle: bare[1] })
  if (bare[2]) found.push({ platform: "linkedin", handle: bare[2] })
  if (bare[3]) found.push({ platform: "tiktok", handle: bare[3] })
  return found
}

function platformOf(word: string): SignupHandle["platform"] | null {
  const value = word.toLowerCase()
  if (value === "instagram" || value === "ig") return "instagram"
  if (value === "x" || value === "twitter") return "x"
  if (value === "linkedin") return "linkedin"
  if (value === "tiktok") return "tiktok"
  return null
}

function dedupe(handles: SignupHandle[]) {
  const seen = new Set<string>()
  return handles.filter((item) => {
    const key = `${item.platform}:${item.handle}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
