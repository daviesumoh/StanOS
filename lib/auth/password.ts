import { randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"

const KEY_LENGTH = 32
const scryptAsync = promisify(scrypt)

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  const hash = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer
  return { salt, hash: hash.toString("hex") }
}

export async function verifyPassword(password: string, salt: string, hash: string) {
  const actual = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer
  const expected = Buffer.from(hash, "hex")
  if (expected.length !== actual.length) return false
  return timingSafeEqual(actual, expected)
}
