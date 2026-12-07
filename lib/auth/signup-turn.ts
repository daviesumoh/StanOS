export const SOCIAL_ASK =
  "Which accounts do you have? Send just the ones you use, each with its app, like:\nig @name\nx @name\ntiktok @name\nlinkedin.com/in/name\nOr text SKIP."

const site = () => (process.env.STANOS_PUBLIC_URL || "https://stanos-production.up.railway.app").replace(/\/$/, "")
const WEB_OFFER_TEXT = () => `Hey! I'm Moot. We can set you up right here, or on your laptop if that's easier, where you can also see your network mapped out: ${site()}/signup\n\nWhat's your name?`
const GREETING = /^(hi|hey|hello|yo|sup|hiya|start|help)[.!?\s]*$/i
const SKIP = /^(skip|none|later|not now|no thanks|no)[.!?\s]*$/i

export type SignupHandle = { platform: "instagram" | "x" | "linkedin" | "tiktok"; handle: string }

export type SignupState = {
  name: string | null
  email: string | null
  hasPassword: boolean
  handles: SignupHandle[]
  socialsSkipped?: boolean
  /** They chose not to give an email (SKIP): sign-up goes on to socials. */
  emailSkipped?: boolean
  /** A request they sent before giving their name, kept until sign-up is done. */
  pendingRequest?: string | null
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
      emailSkipped?: boolean
      /**
       * A real message (a request, a YES/NO) arrived mid sign-up: skip the optional steps and let the
       * agent answer it. Email and socials can always be sent later.
       */
      passThrough?: boolean
      /** A handle sent without its app: the reply asks which app; the next text answers. */
      askApp?: string
      /** Their first text was a real request: keep it and answer it once sign-up is done. */
      pendingRequest?: string
    }

/** Text already has the phone, so the agent collects the remaining details here. */
export function continueSignup(state: SignupState, text: string): SignupAdvance {
  if (state.handles.length > 0 || state.socialsSkipped) return { done: true }

  const message = text.trim()
  if (!state.name) {
    // The first hello also offers the web sign-up, once: some people find it easier, and it shows their network.
    const name = nameIn(message)
    if (!name) {
      // A stranger's first text can be the request itself: keep it rather than drop it.
      if (!state.pendingRequest && isRealMessage(message) && ASK.test(message)) return { done: false, reply: "I can help with that. Quick setup first: what's your name?", pendingRequest: message }
      return { done: false, reply: (GREETING.test(message) || !message) && !state.pendingRequest ? WEB_OFFER_TEXT() : "What's your name?" }
    }
    const saved = state.pendingRequest ? " Got it, I'll get on your ask once you're set up." : ""
    return { done: false, reply: `Nice to meet you, ${name}!${saved} What's your email? It's just for logging in on the web, where you can see your network. Or reply SKIP.`, name }
  }
  if (!state.email && !state.emailSkipped) {
    // An email anywhere in the message ("my email is sam@gmail.com"), not only on its own.
    const email = (message.match(/[^\s@<>"'(),:;]+@[^\s@<>"'(),:;]+\.[a-z]{2,}/i)?.[0] ?? "").toLowerCase()
    if (email) {
      // No password over text: it would sit in the chat forever. "web login" sets one when wanted.
      return { done: false, reply: SOCIAL_ASK, email }
    }
    if (SKIP.test(message)) return { done: false, reply: `No problem. ${SOCIAL_ASK}`, emailSkipped: true }
    // Handles sent instead of an email: keep them and move on (the email is optional).
    const early = withBareHandles(message)
    if (early.length) return { done: false, reply: savedHandles(early), handles: early, emailSkipped: true }
    const lone = bareHandles(message)
    if (lone.length) return { done: false, reply: whichApp(lone[0]), askApp: lone[0], emailSkipped: true }
    if (isRealMessage(message)) return { done: false, reply: "", passThrough: true, emailSkipped: true, socialsSkipped: true }
    if (GREETING.test(message)) return { done: false, reply: "What's your email? It's just for logging in on the web, where you can see your network. Or reply SKIP." }
    // Not an email: answer a question, steer anything else (a photo, a joke), never just repeat.
    if (/\?|^(why|what for|how come|do i have to|is it needed)/i.test(message)) {
      return { done: false, reply: "Only so you can log in on the web and see your network map. I never email you or share it. It's optional: send your email, or reply SKIP." }
    }
    return { done: false, reply: "That's not an email, but no worries. Send your email if you'd like to log in on the web later, or reply SKIP and we'll keep going." }
  }

  if (SKIP.test(message)) {
    return { done: false, reply: "You're set. Text me who you want to meet.", socialsSkipped: true }
  }
  if (!parseSocials(message).length && !bareHandles(message).length && isRealMessage(message)) {
    return { done: false, reply: "", passThrough: true, socialsSkipped: true }
  }
  const handles = withBareHandles(message)
  const bare = handles.length ? bareHandles(message).filter((h) => !handles.some((x) => x.handle === h)) : bareHandles(message)
  if (!handles.length && bare.length) return { done: false, reply: whichApp(bare[0]), askApp: bare[0] }
  if (!handles.length) return { done: false, reply: SOCIAL_ASK }
  const skipped = bare.length ? ` I left out ${bare.map((h) => `@${h}`).join(", ")}: send it with its app, like "ig @${bare[0]}".` : ""
  return { done: false, reply: `${savedHandles(handles)}${skipped}`, handles }
}

const APP_NAMES: Record<SignupHandle["platform"], string> = { instagram: "Instagram", x: "X", tiktok: "TikTok", linkedin: "LinkedIn" }

export const whichApp = (handle: string) => `Which app is @${handle} on? Reply ig, x, tiktok or linkedin.`

/** "Got it: Instagram @a, X @b. On it." with how to fix one. */
export function savedHandles(handles: SignupHandle[]): string {
  const list = handles.map((h) => `${APP_NAMES[h.platform]} ${h.platform === "linkedin" ? h.handle : `@${h.handle}`}`).join(", ")
  return `Got it: ${list}. On it. To fix or add one later, text it with its app, like "x @name".`
}

/** The answer to whichApp: "ig", "it's my x", "tiktok". */
export function appAnswer(text: string): SignupHandle["platform"] | null {
  const m = text.trim().toLowerCase().match(/^(?:it'?s\s+|that'?s\s+|on\s+)?(?:my\s+)?(instagram|insta|ig|x|twitter|tiktok|tt|linkedin|li)[.!]?$/)
  return m ? platformOf(m[1]) : null
}

/**
 * A message that's clearly for the agent, not an answer to a sign-up question: a request of a few
 * words that isn't about the sign-up itself. (YES/NO to an open ask is routed before sign-up.)
 */
function isRealMessage(value: string): boolean {
  const t = value.trim()
  if (/\b(email|why|what for|how come)\b/i.test(t)) return false
  return t.split(/\s+/).length >= 4
}

/**
 * "Two bare handles" is how the card asks ("Text me your Instagram and X handles, like @name and
 * @name"): read them in that order. Labeled handles win; one bare handle still asks which app.
 */
function withBareHandles(text: string): SignupHandle[] {
  const labeled = parseSocials(text)
  if (labeled.length) return labeled
  const bare = bareHandles(text)
  if (bare.length !== 2 || text.replace(/@[a-z0-9._-]+/gi, "").replace(/\b(and|&|my|handles?|are|is|ig|x)\b|[\s,.;:!+&/-]/gi, "")) return []
  return [{ platform: "instagram", handle: bare[0] }, { platform: "x", handle: bare[1] }]
}

/** A first text worth keeping as a request; small talk ("how are you doing") isn't. */
const ASK = /\b(need|find|meet|intro|introduce|looking|who do i know|connect me|want to)\b/i

const GREETING_WORD = /^(hi|hey|hello|yo|sup|hiya|howdy|heya|hola|good (morning|afternoon|evening)|start|help)\b/i

/** The name in "Sam", "I'm Sam", "it's Dana", "Sam here". Null for a greeting ("hi stan", "hi moot") or not a name. */
export function nameIn(value: string): string | null {
  const bare = value.trim()
    .replace(/^(hi|hey|hello|yo)( there| stan(os)?| moot)?[!,.\s]+/i, "")
    .replace(/[!.?,]+$/, "")
    .replace(/^(i'?m|i am|my name is|my name'?s|name'?s|it'?s|this is)\s+/i, "")
    .replace(/\s+here$/i, "")
    .trim()
  if (!bare || GREETING_WORD.test(bare) || /^(there|stan(os)?|moot|everyone|all)$/i.test(bare) || /^web\s*login$/i.test(bare)) return null
  return isName(bare) ? cleanName(bare) : null
}

function isName(value: string) {
  if (!value || GREETING.test(value) || value.includes("@")) return false
  // "I need a makeup artist" is a request, not a name.
  if (value.trim().split(/\s+/).length > 4 || /^(i|i'?m|i'?d|need|want|looking|find|can|could|who|how|what|help|please|intro)\b/i.test(value.trim())) return false
  return /^[\p{L}][\p{L} .'-]{0,78}$/u.test(value)
}

function cleanName(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

/**
 * Handles with their app: "ig @name", "x: name", "my tiktok is @name", or a profile link
 * (instagram.com/name, x.com/name, tiktok.com/@name, linkedin.com/in/name). A handle with no app
 * is never guessed: see bareHandles.
 */
export function parseSocials(text: string): SignupHandle[] {
  const found: SignupHandle[] = []
  const links: [RegExp, SignupHandle["platform"]][] = [
    [/(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-z0-9._]+)/gi, "instagram"],
    [/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([a-z0-9_]+)/gi, "x"],
    [/(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@?([a-z0-9._]+)/gi, "tiktok"],
    [/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([a-z0-9-_%]+)/gi, "linkedin"],
  ]
  let rest = text
  for (const [re, platform] of links) {
    for (const m of text.matchAll(re)) { found.push({ platform, handle: m[1].toLowerCase() }); rest = rest.replace(m[0], " ") }
  }
  // "ig @name", "x: name", "instagram is @name", "my twitter: @name"
  const labeled = /\b(instagram|insta|ig|linkedin|li|tiktok|tt|twitter|x)\b\s*(?:is|=|:|-|handle|username|account)?\s*(?:is|:)?\s*@?([a-z0-9._-]{1,30})\b/gi
  for (const m of rest.matchAll(labeled)) {
    const platform = platformOf(m[1] ?? "")
    const handle = m[2]?.toLowerCase()
    if (!platform || !handle || /^(is|and|my|the|handle|username|account)$/.test(handle)) continue
    found.push({ platform, handle })
  }
  // "@name on ig", "@name (x)"
  // Needs a connector on the same line, so "ig @a\nx @b" doesn't also read "@a … x".
  for (const m of rest.matchAll(/@([a-z0-9._-]+)[ \t]*(?:on|for|\(|-)[ \t]*(?:my[ \t]+)?\b(instagram|insta|ig|linkedin|tiktok|twitter|x)\b/gi)) {
    const platform = platformOf(m[2] ?? "")
    const handle = m[1].toLowerCase()
    if (platform && !found.some((f) => f.handle === handle)) found.push({ platform, handle })
  }
  return dedupe(found)
}

/** @handles in the text that no app was given for. */
export function bareHandles(text: string): string[] {
  const named = new Set(parseSocials(text).map((h) => h.handle))
  return [...text.matchAll(/@([a-z0-9._-]+)/gi)].map((m) => m[1].toLowerCase()).filter((h) => !named.has(h))
}

function platformOf(word: string): SignupHandle["platform"] | null {
  const value = word.toLowerCase()
  if (value === "instagram" || value === "ig" || value === "insta") return "instagram"
  if (value === "x" || value === "twitter") return "x"
  if (value === "linkedin" || value === "li") return "linkedin"
  if (value === "tiktok" || value === "tt") return "tiktok"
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
