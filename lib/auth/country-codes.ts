export type CountryCode = { iso: string; name: string; dial: string }

/** Dial codes for the phone field. Canada is first so a new account starts on +1 Canada. */
export const COUNTRY_CODES: CountryCode[] = [
  { iso: "CA", name: "Canada", dial: "1" },
  { iso: "US", name: "United States", dial: "1" },
  { iso: "GB", name: "United Kingdom", dial: "44" },
  { iso: "AU", name: "Australia", dial: "61" },
  { iso: "NZ", name: "New Zealand", dial: "64" },
  { iso: "IE", name: "Ireland", dial: "353" },
  { iso: "IN", name: "India", dial: "91" },
  { iso: "AE", name: "United Arab Emirates", dial: "971" },
  { iso: "SG", name: "Singapore", dial: "65" },
  { iso: "JP", name: "Japan", dial: "81" },
  { iso: "KR", name: "South Korea", dial: "82" },
  { iso: "CN", name: "China", dial: "86" },
  { iso: "HK", name: "Hong Kong", dial: "852" },
  { iso: "DE", name: "Germany", dial: "49" },
  { iso: "FR", name: "France", dial: "33" },
  { iso: "ES", name: "Spain", dial: "34" },
  { iso: "IT", name: "Italy", dial: "39" },
  { iso: "NL", name: "Netherlands", dial: "31" },
  { iso: "SE", name: "Sweden", dial: "46" },
  { iso: "NO", name: "Norway", dial: "47" },
  { iso: "DK", name: "Denmark", dial: "45" },
  { iso: "CH", name: "Switzerland", dial: "41" },
  { iso: "BR", name: "Brazil", dial: "55" },
  { iso: "MX", name: "Mexico", dial: "52" },
  { iso: "NG", name: "Nigeria", dial: "234" },
  { iso: "ZA", name: "South Africa", dial: "27" },
  { iso: "KE", name: "Kenya", dial: "254" },
]

export function countryFlag(iso: string) {
  return iso.toUpperCase().replace(/./g, (char) => String.fromCodePoint(127397 + char.charCodeAt(0)))
}

export function countryByIso(iso: string) {
  return COUNTRY_CODES.find((country) => country.iso === iso) ?? COUNTRY_CODES[0]
}

/** Split a stored number into a country and the digits after its dial code. An empty number starts as Canada; a saved +1 stays United States. */
export function splitPhone(value: string) {
  const digits = value.replace(/\D/g, "")
  const match = [...COUNTRY_CODES]
    .filter((country) => digits.startsWith(country.dial))
    .sort((a, b) => b.dial.length - a.dial.length || a.iso.localeCompare(b.iso))[0]
  if (!match || !digits) return { iso: "CA", national: digits.replace(/^1/, "") }
  return { iso: match.iso === "CA" ? "US" : match.iso, national: digits.slice(match.dial.length) }
}

export function composePhone(iso: string, national: string) {
  const digits = national.replace(/\D/g, "")
  if (!digits) return ""
  return `+${countryByIso(iso).dial}${digits}`
}
