// The fixed QR: /q/<owner's plain code> opens iMessage to StanOS with the owner's current card typed
// in (lib/cards/cards.ts liveCard). A small page, not a bare redirect: iOS asks before leaving
// Safari for Messages, and the button is there if the redirect is blocked.
import { liveCard, smsLink } from "@/lib/cards/cards"

export const dynamic = "force-dynamic"

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = /^[A-Za-z0-9]{6}$/.test(code) ? liveCard(code) : null
  if (!card) return new Response("This StanOS code isn't active.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } })
  const link = esc(smsLink(card))
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>StanOS</title><meta http-equiv="refresh" content="0;url=${link}"><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;font:17px/1.4 system-ui,sans-serif;background:#fff;color:#101214}a{display:inline-block;margin-top:16px;padding:14px 22px;border-radius:14px;background:#5b4cff;color:#fff;text-decoration:none;font-weight:600}main{text-align:center;padding:24px}</style></head><body><main><p>Opening iMessage to StanOS…</p><a href="${link}">Text StanOS</a></main></body></html>`
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
}
