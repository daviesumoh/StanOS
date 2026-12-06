import { publicUrl } from "@/lib/cards/cards"
import { sendLinqMessage } from "@/lib/linq/send"
import { openStanLink } from "@/lib/stan/links"

export const dynamic = "force-dynamic"

/** A tracked Stan link: tells the creator it was opened, then on to the product with ?ref=. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const to = await openStanLink(code, sendLinqMessage)
  return Response.redirect(to ?? publicUrl(), 302)
}
