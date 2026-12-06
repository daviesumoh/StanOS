import { timingSafeEqual } from "node:crypto"

/** Constant-time check of the admin key header. */
export function adminOk(req: Request): boolean {
  const key = process.env.STANOS_ADMIN_KEY ?? ""
  const got = req.headers.get("x-admin-key") ?? ""
  return Boolean(key) && got.length === key.length && timingSafeEqual(Buffer.from(got), Buffer.from(key))
}
