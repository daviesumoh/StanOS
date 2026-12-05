export const INTENTS = ["intros", "collabs", "sales", "events"] as const

export type Intent = (typeof INTENTS)[number]

export type Socials = {
  instagram: string
  x: string
  linkedin: string
  tiktok: string
}

export type Profile = {
  name: string
  phone: string
  city: string
  org: string
  role: string
  bio: string
  intents: Intent[]
  note: string
  socials: Socials
  onboarded: boolean
}

export type PublicUser = {
  id: string
  email: string
  profile: Profile
}

export const emptySocials = (): Socials => ({
  instagram: "",
  x: "",
  linkedin: "",
  tiktok: "",
})

export function emptyProfile(name = ""): Profile {
  return {
    name,
    phone: "",
    city: "",
    org: "",
    role: "",
    bio: "",
    intents: [],
    note: "",
    socials: emptySocials(),
    onboarded: false,
  }
}
