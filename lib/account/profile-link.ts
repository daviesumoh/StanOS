export function profileLink(platform: string, handle: string): string | null {
  const clean = handle.replace(/^@/, "").trim()
  if (!clean) return null
  const base: Record<string, string> = {
    instagram: "https://www.instagram.com/", x: "https://x.com/", linkedin: "https://www.linkedin.com/in/",
    tiktok: "https://www.tiktok.com/@", luma: "https://lu.ma/", github: "https://github.com/",
  }
  const url = base[platform.toLowerCase()]
  return url ? `${url}${encodeURIComponent(clean)}` : null
}
