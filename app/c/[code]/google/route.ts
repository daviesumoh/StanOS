import { findCard } from "@/lib/cards/cards"
import { googleSaveUrl, googleWalletOn } from "@/lib/cards/wallet"

export const dynamic = "force-dynamic"

/** Redirects to "Save to Google Wallet" for the card. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = findCard(code)
  if (!card) return new Response("This card isn't active.", { status: 404 })
  if (!googleWalletOn()) return new Response("Google Wallet isn't set up on this server yet.", { status: 501 })
  return Response.redirect(googleSaveUrl(card), 302)
}
