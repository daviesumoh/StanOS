import { cardOwner, findCard } from "@/lib/cards/cards"
import { JoinForm } from "./join-form"

export const dynamic = "force-dynamic"

/** Where a card's QR code lands: first name and number, then StanOS takes over. */
export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = findCard(code)
  const owner = card ? cardOwner(card) : null
  const ownerName = (owner?.name ?? "").split(/\s+/)[0] || null
  return <JoinForm code={code.toUpperCase()} ownerName={card && owner ? ownerName : null} />
}
