import { timingSafeEqual } from "node:crypto"

/** Constant-time check of the admin key header. */
export function adminOk(req: Request): boolean {
  const key = process.env.STANOS_ADMIN_KEY ?? ""
  const got = req.headers.get("x-admin-key") ?? ""
  const a = Buffer.from(got), b = Buffer.from(key)
  return Boolean(key) && a.length === b.length && timingSafeEqual(a, b)
}
