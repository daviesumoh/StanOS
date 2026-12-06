import { z } from "zod"
import { INTENTS } from "@/lib/auth/types"

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Add your name.").max(80, "Keep your name under 80 characters."),
  email: z.string().trim().email("Use a valid email.").max(200).refine((e) => !/@signin\.stanos$/i.test(e), "Use your own email."),
  password: z.string().min(8, "Use at least 8 characters.").max(200),
  phone: z.string().trim().min(1, "Add the phone number StanOS should text.").max(32),
})

export const loginSchema = z.object({
  email: z.string().trim().email("Use a valid email.").max(200),
  password: z.string().min(1, "Enter your password.").max(200),
})

const socialsSchema = z.object({
  instagram: z.string().trim().max(80).optional(),
  x: z.string().trim().max(80).optional(),
  linkedin: z.string().trim().max(160).optional(),
  tiktok: z.string().trim().max(80).optional(),
})

export const profileSchema = z.object({
  email: z.string().trim().email("Use a valid email.").max(200).refine((e) => !/@signin\.stanos$/i.test(e), "Use your own email.").optional(),
  name: z.string().trim().min(1, "Add your name.").max(80).optional(),
  phone: z.string().trim().max(32).optional(),
  city: z.string().trim().max(80).optional(),
  org: z.string().trim().max(80).optional(),
  role: z.string().trim().max(80).optional(),
  bio: z.string().trim().max(500).optional(),
  intents: z.array(z.enum(INTENTS)).max(4).optional(),
  note: z.string().trim().max(280).optional(),
  socials: socialsSchema.optional(),
  onboarded: z.boolean().optional(),
})

export type SignupInput = z.infer<typeof signupSchema>
export type ProfileInput = z.infer<typeof profileSchema>

export function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message ?? "Check the form and try again."
}

/** Empty string clears the number. A 10-digit US number gains +1. Invalid input returns null. */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return ""
  const compact = trimmed.replace(/[^\d+]/g, "")
  let value = compact
  if (!value.startsWith("+")) {
    if (value.length === 10) value = `+1${value}`
    else if (value.length === 11 && value.startsWith("1")) value = `+${value}`
    else value = `+${value}`
  }
  return /^\+[1-9]\d{6,14}$/.test(value) ? value : null
}

export function normalizeHandle(input: string) {
  const trimmed = input.trim()
  if (!trimmed) return ""
  const withoutAt = trimmed.replace(/^@+/, "")
  // A link: anything with :// or a host followed by a path. A dot alone isn't one:
  // "mike.jones" is an Instagram username.
  // "luke.tv" and "name.io" are usernames: only a host followed by "/" is a link.
  const looksLikeLink = withoutAt.includes("://") || /^([a-z0-9-]+\.)+[a-z]{2,}\//i.test(withoutAt)
  // A social site's own address with no profile ("instagram.com") names nobody.
  if (/^(https?:\/\/)?(www\.|[a-z]{2}\.|m\.|mobile\.)?(linkedin|instagram|x|twitter|tiktok|threads)\.(com|net)\/?$/i.test(withoutAt)) return ""
  if (!looksLikeLink) return withoutAt.replace(/\s+/g, "").slice(0, 80)
  try {
    const url = new URL(withoutAt.includes("://") ? withoutAt : `https://${withoutAt}`)
    const host = url.hostname.toLowerCase()
    const parts = url.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p) } catch { return p } })
    const clean = (s: string | undefined) => (s ?? "").replace(/^@+/, "").slice(0, 80)
    // The handle is a known segment on each site, wherever the link goes after it.
    if (/(^|\.)linkedin\.com$/.test(host)) return clean(parts[0] === "in" || parts[0] === "pub" ? parts[1] : "")
    if (/(^|\.)(x|twitter|instagram|threads\.net|tiktok)\.com$/.test(host) || /(^|\.)threads\.net$/.test(host)) {
      // Paths that aren't accounts: posts, reels, share links; X's intent links name it in a param.
      if (/^(intent|share)$/i.test(parts[0] ?? "")) return clean(url.searchParams.get("screen_name") ?? "")
      const first = /^(p|reel|reels|tv|explore|stories|i|home|search|hashtag|video|t)$/i.test(parts[0] ?? "") ? "" : parts[0] ?? ""
      // vm.tiktok.com/<code> short links don't name the account.
      return /^vm\.|^vt\./.test(host) ? "" : clean(first)
    }
    return clean(parts.at(-1))
  } catch {
    return withoutAt.replace(/\s+/g, "").slice(0, 80)
  }
}

export function formatPhone(phone: string) {
  const match = phone.match(/^\+1(\d{3})(\d{3})(\d{4})$/)
  if (!match) return phone
  return `+1 (${match[1]}) ${match[2]}-${match[3]}`
}
