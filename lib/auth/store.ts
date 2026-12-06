import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { hashPassword, verifyPassword } from "@/lib/auth/password"
import { emptyProfile, type Profile, type PublicUser, type Socials } from "@/lib/auth/types"
import type { ProfileInput, SignupInput } from "@/lib/auth/validate"
import { normalizeHandle, normalizePhone } from "@/lib/auth/validate"

type StoredAccount = PublicUser & {
  password: { salt: string; hash: string }
  createdAt: string
  /** Sign-in providers linked to this account: "google:<sub>", "github:<id>", "x:<id>". */
  identities?: string[]
  /** Set when a provider (Google, GitHub) verified this account's email. Password sign-ups
   * never prove their email, so they are never linked to a provider sign-in by email. */
  emailVerified?: boolean
  /** The iMessage user that made or claimed this account by texting "web login" from its own
   * number: the one text thread this web account is proven to own (lib/account/activity.ts). */
  textUserId?: string
  /** When the profile phone last changed (ISO). Grandfathered links don't survive a phone change. */
  phoneChangedAt?: string
}

export class EmailTakenError extends Error {
  constructor() {
    super("An account with that email already exists.")
    this.name = "EmailTakenError"
  }
}

export class PhoneInvalidError extends Error {
  constructor() {
    super("Use a phone number with a country code, like +1 205 555 0123.")
    this.name = "PhoneInvalidError"
  }
}

let chain: Promise<unknown> = Promise.resolve()

function locked<T>(fn: () => Promise<T>) {
  const run = chain.then(fn, fn)
  chain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function accountsFile(dir: string) {
  return path.join(dir, "accounts.json")
}

export function defaultDataDir() {
  return process.env.STANOS_DATA_DIR || path.join(process.cwd(), "data")
}

async function readAccounts(dir: string): Promise<StoredAccount[]> {
  try {
    const raw = await readFile(accountsFile(dir), "utf8")
    const parsed = JSON.parse(raw) as { accounts?: StoredAccount[] }
    return Array.isArray(parsed.accounts) ? parsed.accounts : []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}

async function writeAccounts(dir: string, accounts: StoredAccount[]) {
  const file = accountsFile(dir)
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify({ accounts }, null, 2))
  await rename(tmp, file)
}

export function toPublic(account: StoredAccount): PublicUser {
  return { id: account.id, email: account.email, profile: account.profile }
}

export async function createAccount(input: SignupInput & { textUserId?: string }, dir = defaultDataDir()) {
  const email = input.email.toLowerCase()
  const phone = input.phone === undefined ? "" : normalizePhone(input.phone)
  if (phone === null) throw new PhoneInvalidError()
  const password = await hashPassword(input.password)
  return locked(async () => {
    const accounts = await readAccounts(dir)
    if (accounts.some((account) => account.email === email)) throw new EmailTakenError()
    const account: StoredAccount = {
      id: crypto.randomUUID(),
      email,
      password,
      profile: { ...emptyProfile(input.name.trim()), phone },
      createdAt: new Date().toISOString(),
      ...(input.textUserId ? { textUserId: input.textUserId } : {}),
    }
    accounts.push(account)
    await writeAccounts(dir, accounts)
    return toPublic(account)
  })
}

export async function authenticate(email: string, password: string, dir = defaultDataDir()) {
  const accounts = await readAccounts(dir)
  const account = accounts.find((item) => item.email === email.toLowerCase())
  if (!account) return null
  if (!(await verifyPassword(password, account.password.salt, account.password.hash))) return null
  return toPublic(account)
}

/** Why a login failed: no account for that email, or the wrong password. */
export async function loginProblem(email: string, dir = defaultDataDir()): Promise<"no_account" | "wrong_password"> {
  const accounts = await readAccounts(dir)
  return accounts.some((item) => item.email === email.toLowerCase()) ? "wrong_password" : "no_account"
}

/**
 * "Continue with Google / GitHub / X": the account linked to that identity; else, for a
 * provider-verified email, the account with that email (now linked); else a new account with
 * an unusable password (they sign in with the provider, or set one with "web login").
 */
export async function oauthAccount(id: { provider: string; subject: string; email: string | null; name: string | null; handle: string | null }, dir = defaultDataDir()): Promise<{ user: PublicUser; created: boolean }> {
  const key = `${id.provider}:${id.subject}`
  const password = await hashPassword(crypto.randomUUID() + crypto.randomUUID())
  return locked(async () => {
    const accounts = await readAccounts(dir)
    const linked = accounts.find((a) => a.identities?.includes(key))
    if (linked) return { user: toPublic(linked), created: false }
    const byEmail = id.email ? accounts.find((a) => a.email === id.email) : undefined
    if (byEmail) {
      // Only an account whose email a provider already verified: anyone could have signed up
      // with this address and a password, and must not receive this person's sign-in.
      if (!byEmail.emailVerified) throw new EmailTakenError()
      byEmail.identities = [...(byEmail.identities ?? []), key]
      await writeAccounts(dir, accounts)
      return { user: toPublic(byEmail), created: false }
    }
    const profile = emptyProfile((id.name ?? id.handle ?? "").trim().slice(0, 80))
    if (id.provider === "x" && id.handle) profile.socials = { ...profile.socials, x: normalizeHandle(id.handle) }
    const account: StoredAccount = {
      id: crypto.randomUUID(),
      // X shares no email: a placeholder until onboarding asks for theirs.
      email: id.email ?? `${id.provider}-${id.subject}@signin.stanos`,
      password,
      profile,
      createdAt: new Date().toISOString(),
      identities: [key],
      emailVerified: Boolean(id.email),
    }
    accounts.push(account)
    await writeAccounts(dir, accounts)
    return { user: toPublic(account), created: true }
  })
}

export class IdentityTakenError extends Error {
  constructor() {
    super("That sign-in is already linked to another StanOS account.")
    this.name = "IdentityTakenError"
  }
}

/**
 * A signed-in user links a provider ("Continue with X" while logged in). The identity moves off
 * an unfinished placeholder account (made by an earlier sign-in, never onboarded); one held by a
 * real account is refused.
 */
export async function linkIdentity(accountId: string, provider: string, subject: string, dir = defaultDataDir()): Promise<PublicUser> {
  const key = `${provider}:${subject}`
  return locked(async () => {
    const accounts = await readAccounts(dir)
    const me = accounts.find((a) => a.id === accountId)
    if (!me) throw new Error("no such account")
    const holder = accounts.find((a) => a.id !== accountId && a.identities?.includes(key))
    if (holder) {
      const placeholder = /@signin\.stanos$/.test(holder.email) && !holder.profile.onboarded
      if (!placeholder) throw new IdentityTakenError()
      holder.identities = (holder.identities ?? []).filter((k) => k !== key)
    }
    if (!me.identities?.includes(key)) me.identities = [...(me.identities ?? []), key]
    await writeAccounts(dir, accounts)
    return toPublic(me)
  })
}

export async function findAccount(id: string, dir = defaultDataDir()) {
  const accounts = await readAccounts(dir)
  const account = accounts.find((item) => item.id === id)
  return account ? toPublic(account) : null
}

/** What proves which text thread a web account owns: the iMessage user that claimed it by
 * texting "web login", when it was made, and whether a provider verified its email. */
export async function accountTextUser(id: string, dir = defaultDataDir()) {
  const accounts = await readAccounts(dir)
  const account = accounts.find((item) => item.id === id)
  if (!account) return null
  return { textUserId: account.textUserId ?? null, createdAt: account.createdAt, emailVerified: Boolean(account.emailVerified), phoneChangedAt: account.phoneChangedAt ?? null }
}

/** The web account with this email, with its phone, for "web login" over text. */
export async function findAccountByEmail(email: string, dir = defaultDataDir()) {
  const accounts = await readAccounts(dir)
  const account = accounts.find((item) => item.email === email.toLowerCase())
  return account ? { id: account.id, phone: account.profile.phone } : null
}

/** Mark a web account as owned by the iMessage user that texted "web login" for it. */
export async function claimForTextUser(accountId: string, textUserId: string, dir = defaultDataDir()) {
  return locked(async () => {
    const accounts = await readAccounts(dir)
    const account = accounts.find((item) => item.id === accountId)
    if (!account) return false
    account.textUserId = textUserId
    await writeAccounts(dir, accounts)
    return true
  })
}

/** Password hash for the signed-in account, so a text thread can use the same login. */
export async function accountCredential(id: string, dir = defaultDataDir()) {
  const accounts = await readAccounts(dir)
  const account = accounts.find((item) => item.id === id)
  return account?.password ?? null
}

export async function updateProfile(id: string, patch: ProfileInput, dir = defaultDataDir()) {
  return locked(async () => {
    const accounts = await readAccounts(dir)
    const account = accounts.find((item) => item.id === id)
    if (!account) return null
    if (patch.email !== undefined) {
      const email = patch.email.toLowerCase()
      if (accounts.some((item) => item.email === email && item.id !== account.id)) throw new EmailTakenError()
      if (email !== account.email) account.emailVerified = false // a typed email is unproven
      account.email = email
    }
    const before = account.profile.phone
    account.profile = applyProfile(account.profile, patch)
    if (account.profile.phone !== before) account.phoneChangedAt = new Date().toISOString()
    await writeAccounts(dir, accounts)
    return toPublic(account)
  })
}

function applyProfile(current: Profile, patch: ProfileInput): Profile {
  const next: Profile = {
    ...current,
    socials: { ...current.socials },
    intents: [...current.intents],
  }
  if (patch.name !== undefined) next.name = patch.name
  if (patch.city !== undefined) next.city = patch.city
  if (patch.org !== undefined) next.org = patch.org
  if (patch.role !== undefined) next.role = patch.role
  if (patch.bio !== undefined) next.bio = patch.bio
  if (patch.note !== undefined) next.note = patch.note
  if (patch.intents !== undefined) next.intents = patch.intents
  if (patch.onboarded !== undefined) next.onboarded = patch.onboarded
  if (patch.phone !== undefined) {
    const phone = normalizePhone(patch.phone)
    if (phone === null) throw new PhoneInvalidError()
    next.phone = phone
  }
  if (patch.socials) {
    const socials: Socials = { ...next.socials }
    for (const key of ["instagram", "x", "linkedin", "tiktok"] as const) {
      const value = patch.socials[key]
      if (value !== undefined) socials[key] = normalizeHandle(value)
    }
    next.socials = socials
  }
  return next
}
