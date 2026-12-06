import { cacheGet, cacheSet } from "@/lib/cache"
import { sendLinqMessage } from "@/lib/linq/send"
import type { StanLink } from "@/lib/stan/links"
import { saleFromZapier } from "@/lib/stan/stan"
import { network } from "@/lib/tools/network-data"

export const dynamic = "force-dynamic"

/**
 * A Stan sale, from the creator's Zapier (Stan → "New purchase" → Webhook POST here with
 * ?key=STAN_WEBHOOK_KEY; body: order_id, amount, currency, product_name, ref). A sale whose ref
 * is a StanOS link is credited: the creator hears who bought, and the friend who made the intro
 * gets a thank-you. Idempotent on order_id.
 */
export async function POST(req: Request) {
  const key = process.env.STAN_WEBHOOK_KEY
  if (!key || new URL(req.url).searchParams.get("key") !== key) return new Response("forbidden", { status: 403 })
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return new Response("bad json", { status: 400 })
  const link = typeof body.ref === "string" ? cacheGet<StanLink>("stan-link", body.ref) : null
  const sale = saleFromZapier(body, link?.creatorUserId ?? "unknown")
  if (!sale) return new Response("missing order_id or amount", { status: 400 })
  if (cacheGet("stan-sale", sale.order_id)) return Response.json({ ok: true, duplicate: true })
  cacheSet("stan-sale", sale.order_id, true, 365 * 86_400_000)
  if (!link) return Response.json({ ok: true, credited: false })
  const money = `${(sale.amount_cents / 100).toFixed(2).replace(/\.00$/, "")} ${sale.currency}`
  await sendLinqMessage(link.creatorPhone, `${link.targetName} bought ${sale.offering_title ?? link.title} (${money}) from the link I sent.`).catch(() => undefined)
  const friend = link.friendPersonId ? network.users.find((u) => u.person_id === link.friendPersonId) : null
  if (friend?.phone && !friend.phone.startsWith("web:")) {
    await sendLinqMessage(friend.phone, `Your intro paid off: ${link.targetName} bought ${link.creatorName}'s ${link.title}. ${link.creatorName} says thank you!`).catch(() => undefined)
  }
  return Response.json({ ok: true, credited: true })
}
