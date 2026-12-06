// Guest-list screenshots on the server: a vision model reads names and @handles off the image.
// (lib/ingest/screenshot.ts uses Apple Vision, which only runs on macOS; Railway is Linux.)
// Uses the agent's OpenAI-compatible endpoint (OpenRouter): STANOS_VISION_MODEL, else the model in
// STANOS_MODEL. Images come from Linq's media URLs; read once each and cached for a day.

import { DAY, remember } from "@/lib/cache"
import { contact, type Contact } from "./types.ts"
import { handle as norm } from "./util.ts"

type Fetch = typeof fetch

export const visionModel = () => process.env.STANOS_VISION_MODEL?.trim() || (process.env.STANOS_MODEL?.trim().split(":")[1] ?? "")
export const visionOn = () => Boolean(visionModel() && process.env.OPENAI_API_KEY)

async function imageData(url: string, f: Fetch): Promise<string | null> {
  const tries: Record<string, string>[] = [{}]
  if (process.env.LINQ_API_KEY) tries.push({ Authorization: `Bearer ${process.env.LINQ_API_KEY}` })
  for (const headers of tries) {
    try {
      const res = await f(url, { headers })
      if (!res.ok) continue
      const type = res.headers.get("content-type")?.split(";")[0] || "image/jpeg"
      if (!type.startsWith("image/")) continue
      const bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length > 15_000_000) return null
      return `data:${type};base64,${bytes.toString("base64")}`
    } catch { /* next */ }
  }
  return null
}

const PROMPT = `This is a screenshot of an event guest list, attendee list, or a social app's list of people.
List every person shown. Return JSON only: {"people":[{"name":"Full Name or null","handle":"instagram/x handle without @ or null"}]}.
Skip the app's own buttons, headings, counts, and the viewer's own status bar. Don't guess names that aren't visible.`

/** People visible in guest-list screenshots. Empty when vision isn't set up or nothing reads. */
export async function guestsFromImages(urls: string[], f: Fetch = fetch): Promise<Contact[]> {
  if (!visionOn() || !urls.length) return []
  const out: Contact[] = []
  const seen = new Set<string>()
  for (const url of urls.slice(0, 4)) {
    const people = await remember("vision:guests", url, DAY, async () => {
      const data = await imageData(url, f)
      if (!data) return [] as { name: string | null; handle: string | null }[]
      const base = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")
      const res = await f(`${base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: visionModel(),
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url: data } }] }],
        }),
      })
      if (!res.ok) throw new Error(`vision ${res.status}: ${(await res.text()).slice(0, 200)}`)
      const body = await res.json() as { choices?: { message?: { content?: string } }[] }
      const text = body.choices?.[0]?.message?.content ?? ""
      const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
      try { return ((JSON.parse(json) as { people?: { name?: string | null; handle?: string | null }[] }).people ?? []).map((p) => ({ name: p.name?.trim() || null, handle: p.handle?.replace(/^@/, "").trim() || null })) } catch { return [] }
    }).catch((e) => { console.error(`[vision] ${String(e).slice(0, 200)}`); return [] })
    for (const p of people) {
      const h = p.handle && /^[\w.]{1,30}$/.test(p.handle) ? norm(p.handle) : null
      const key = (h ?? p.name ?? "").toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(contact("screenshot", { name: p.name, handles: h ? [{ platform: "instagram", handle: h }] : [] }))
    }
  }
  return out
}
