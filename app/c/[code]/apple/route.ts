import { findCard } from "@/lib/cards/cards"
import { applePass, appleWalletOn } from "@/lib/cards/wallet"

export const dynamic = "force-dynamic"

function soon(wallet: string, code: string) {
  return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>StanOS</title><body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f4f4f5"><main style="background:#fff;border-radius:20px;padding:32px 28px;max-width:340px;text-align:center"><h1 style="font-size:22px;margin:0 0 8px">${wallet} is almost ready</h1><p style="color:#52525b;line-height:1.45">Wallet passes for StanOS cards are coming in the next few days. For now, save the card page to your home screen: Share → Add to Home Screen.</p><a href="/c/${code}" style="display:block;margin-top:16px;padding:14px 0;border-radius:12px;background:#0a84ff;color:#fff;font-weight:600;text-decoration:none">Back to the card</a></main></body>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } })
}


/** The card as an Apple Wallet pass. Safari on iPhone offers "Add" straight away. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = findCard(code)
  if (!card) return new Response("This card isn't active.", { status: 404 })
  if (!appleWalletOn()) return soon("Apple Wallet", card.code)
  const body = await applePass(card)
  return new Response(new Uint8Array(body), {
    headers: { "Content-Type": "application/vnd.apple.pkpass", "Content-Disposition": `attachment; filename="stanos-${card.code}.pkpass"` },
  })
}
