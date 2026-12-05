import { findCard } from "@/lib/cards/cards"
import { applePass, appleWalletOn } from "@/lib/cards/wallet"

export const dynamic = "force-dynamic"

/** The card as an Apple Wallet pass. Safari on iPhone offers "Add" straight away. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = findCard(code)
  if (!card) return new Response("This card isn't active.", { status: 404 })
  if (!appleWalletOn()) return new Response("Apple Wallet isn't set up on this server yet.", { status: 501 })
  const body = await applePass(card)
  return new Response(new Uint8Array(body), {
    headers: { "Content-Type": "application/vnd.apple.pkpass", "Content-Disposition": `attachment; filename="stanos-${card.code}.pkpass"` },
  })
}
