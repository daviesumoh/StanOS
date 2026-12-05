// Stan connector (issue #3, task 9).
//
// Stan publishes no developer API or sale webhooks that we could find (Dec 2026); Zapier has
// Stan triggers. So, per docs/3-agent-and-ranking.md open question 2:
//   - offerings come from an OfferingSource: a mock now, the public store page or a real API later.
//   - each intro gets a link_code; our /r/<code> link logs the click and redirects to the
//     offering with ?ref=<code>.
//   - sales arrive through ingestSale(), called by a Zapier webhook or the demo's
//     "simulate sale" button. A sale with a known link_code thanks the intro's friend.

import { createHash } from 'node:crypto';

export type Uuid = string;

/** Matches the `offerings` table in docs/2-data-model.md. */
export interface Offering {
  id: Uuid;
  user_id: Uuid;
  title: string;
  type: 'course' | 'product' | 'booking' | 'membership';
  price_cents: number;
  currency: string;
  url: string;
  source: 'stan' | 'store_page';
  updated_at: string;
}

export interface OfferingSource {
  fetch(user_id: Uuid): Promise<Omit<Offering, 'id' | 'updated_at'>[]>;
}

export interface OfferingStore {
  upsertOfferings(user_id: Uuid, rows: Offering[]): Promise<void>;
  listOfferings(user_id: Uuid): Promise<Offering[]>;
}

/** Sync from the source into `offerings`. Stable ids so re-syncs update in place. */
export async function syncOfferings(user_id: Uuid, src: OfferingSource, store: OfferingStore, now = new Date()) {
  const rows = (await src.fetch(user_id)).map((o) => ({
    ...o,
    id: stableId(`${user_id}|${o.url}`),
    updated_at: now.toISOString(),
  }));
  await store.upsertOfferings(user_id, rows);
  return rows.length;
}

/** Tool: get_offerings(). Cheapest first, since a low-cost offer is the easiest collab hook. */
export async function getOfferings(user_id: Uuid, store: OfferingStore): Promise<Offering[]> {
  return [...(await store.listOfferings(user_id))].sort((a, b) => a.price_cents - b.price_cents);
}

/** intros.link_code: short, unique per intro, not guessable from the id alone. */
export function linkCode(intro_id: Uuid, salt = process.env.LINK_SALT ?? 'stanos'): string {
  return createHash('sha256').update(`${salt}|${intro_id}`).digest('base64url').slice(0, 8);
}

export function trackedLink(appUrl: string, code: string) {
  return `${appUrl.replace(/\/$/, '')}/r/${code}`;
}

/** GET /r/:code target: the offering page with ?ref=<code>. */
export function redirectTarget(offeringUrl: string, code: string) {
  const u = new URL(offeringUrl);
  u.searchParams.set('ref', code);
  return u.toString();
}

export interface Sale {
  order_id: string;
  creator_user_id: Uuid;
  amount_cents: number;
  currency: string;
  link_code: string | null;
  offering_title: string | null;
}

/** Normalise a Zapier webhook body. Zapier passes money as a dollar string ("19.00"). */
export function saleFromZapier(body: Record<string, unknown>, creator_user_id: Uuid): Sale {
  const cents = body.amount_cents !== undefined
    ? Number(body.amount_cents)
    : Math.round(parseFloat(String(body.amount ?? body.price ?? '0')) * 100);
  return {
    order_id: String(body.order_id ?? body.id ?? ''),
    creator_user_id,
    amount_cents: Number.isFinite(cents) ? cents : 0,
    currency: String(body.currency ?? 'usd').toUpperCase(),
    link_code: typeof body.ref === 'string' && body.ref ? body.ref : null,
    offering_title: typeof body.product_name === 'string' ? body.product_name : null,
  };
}

export interface SaleDeps {
  /** intros row with this link_code, if any. */
  introByLinkCode(code: string): Promise<{ id: Uuid; user_id: Uuid; friend_id: Uuid | null } | null>;
  /** Record the sale; returns false if this order_id was already recorded (webhook retry). */
  recordSale(sale: Sale, intro_id: Uuid | null): Promise<boolean>;
  name(person_or_user: Uuid): Promise<string>;
}

export interface ThankYou {
  intro_id: Uuid;
  friend_id: Uuid;
  text: string;
}

/** POST /api/stan/sale. Returns the thank-you to send, or null. Idempotent on order_id. */
export async function ingestSale(sale: Sale, deps: SaleDeps): Promise<ThankYou | null> {
  const intro = sale.link_code ? await deps.introByLinkCode(sale.link_code) : null;
  const valid = intro && intro.user_id === sale.creator_user_id ? intro : null;
  const fresh = await deps.recordSale(sale, valid?.id ?? null);
  if (!fresh || !valid || !valid.friend_id) return null;
  const friend = (await deps.name(valid.friend_id)).split(' ')[0];
  const creator = (await deps.name(sale.creator_user_id)).split(' ')[0];
  const what = sale.offering_title ?? 'something';
  const money = `${(sale.amount_cents / 100).toFixed(2).replace(/\.00$/, '')} ${sale.currency}`;
  return {
    intro_id: valid.id,
    friend_id: valid.friend_id,
    text: `Hey ${friend}, someone from the intro you made bought ${what} (${money}). ${creator} says thank you!`,
  };
}

function stableId(s: string) {
  const h = createHash('sha256').update(s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
