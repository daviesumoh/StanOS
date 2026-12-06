/** The StanOS iMessage line. Replies are sent from this number, and the site links to it. */
export const LINQ_NUMBER = "+19492322007"

export const LINQ_NUMBER_DISPLAY = "+1 (949) 232-2007"

export const LINQ_SMS = `sms:${LINQ_NUMBER}`

/** Previous sandbox line. Ignored if it is still set in the environment. */
const RETIRED_LINE = "+12055030476"

/** The number texts and card links use: STANOS_NUMBER, else LINQ_FROM, else +1 (949) 232-2007. */
export function configuredLine(): string {
  for (const key of ["STANOS_NUMBER", "LINQ_FROM"] as const) {
    const value = process.env[key]?.trim()
    if (value && value !== RETIRED_LINE) return value
  }
  return LINQ_NUMBER
}
