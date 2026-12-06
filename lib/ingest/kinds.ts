import type { Kind } from "./detect.ts"
import type { Source } from "./types.ts"

export const SOURCE_OF: Record<Kind, Source> = {
  instagram: "ig_export", facebook: "fb_export", linkedin: "linkedin", contacts: "contacts", calendar: "calendar", mbox: "gmail",
  x: "x_export", tiktok: "tiktok_export", snapchat: "snapchat_export", telegram: "telegram_export", whatsapp: "whatsapp_export", discord: "discord_export",
}

export const KIND_LABEL: Record<Kind, string> = {
  instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", contacts: "contacts", calendar: "calendar", mbox: "email",
  x: "X", tiktok: "TikTok", snapchat: "Snapchat", telegram: "Telegram", whatsapp: "WhatsApp", discord: "Discord",
}
