import type { PublicUser } from "@/lib/auth/types"

export async function sendJson<T>(url: string, method: "POST" | "PATCH", body: unknown) {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as { user?: T; error?: string }
    if (!response.ok) return { ok: false as const, error: data.error || "Something went wrong. Try again." }
    return { ok: true as const, data }
  } catch {
    return { ok: false as const, error: "Can't reach StanOS right now. Try again." }
  }
}

export type SessionResponse = { user: PublicUser }

/** Full navigation so the new session cookie is on the next page immediately. */
export function go(path: string) {
  window.location.assign(path)
}
