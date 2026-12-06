// The app names a user by one string, kept in the store and the network as `phone`: a number
// ("+14165550101"), an Apple ID email for an iMessage sender without one, "x:<id>" for someone
// who DMs @stanos__ on X, or "web:<token>" for a web card sign-up. The users table keeps each
// kind in its own column (supabase/migrations/20261206160000_user_identities.sql).

/** An E.164 phone number, as users.phone and connections.phone hold it. */
export const PHONE = /^\+[1-9][0-9]{6,14}$/
/** An email address, as the schema's checks accept it. */
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export type UserColumn = "phone" | "imessage_email" | "x_user_id" | "web_token"
export type UserIdentity = Record<UserColumn, string | null>

/** The users column an address is stored in, and its value there; null if it is none of them. */
export function userColumn(address: string): { column: UserColumn; value: string } | null {
  if (PHONE.test(address)) return { column: "phone", value: address }
  const x = /^x:([0-9]{1,25})$/.exec(address)
  if (x) return { column: "x_user_id", value: x[1] }
  const web = /^web:([0-9a-f]{32})$/.exec(address)
  if (web) return { column: "web_token", value: web[1] }
  const email = address.toLowerCase()
  if (EMAIL.test(email)) return { column: "imessage_email", value: email }
  return null
}

/**
 * userColumn for a save. An address that is none of the four throws with SQLSTATE 22023 (class
 * 22), so a queued save reports it as refused rather than retrying it.
 */
export function userColumnFor(address: string): { column: UserColumn; value: string } {
  const reach = userColumn(address)
  if (!reach) throw Object.assign(new Error("a user's address is no phone, Apple ID email, x:<id> or web:<token>"), { code: "22023" })
  return reach
}

/** The app's string for a users row. A phone comes first: it is how StanOS texts them. */
export function addressOf(u: UserIdentity): string {
  if (u.phone) return u.phone
  if (u.imessage_email) return u.imessage_email
  if (u.x_user_id) return `x:${u.x_user_id}`
  if (u.web_token) return `web:${u.web_token}`
  throw new Error("a users row with no way to reach them")
}
