// Stan connector (issue #3, task 9).
//
// Stan publishes no developer API or sale webhooks that we could find (Dec 2026); Zapier has
// Stan triggers. So, per docs/3-agent-and-ranking.md open question 2:
//   - offerings come from an OfferingSource: a mock now, the public store page or a real API later.
//   - each intro gets a link_code; our /r/<code> link logs the click and redirects to the
//     offering with ?ref=<code>.
//   - sales arrive through ingestSale(), called by a Zapier webhook or the demo's
//     "simulate sale" button. A sale with a known link_code thanks the intro's friend.

import { createHash, randomBytes } from 'node:crypto';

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

/**
 * intros.link_code: random, 10 URL-safe characters (60 bits), set when the intro row is created.
 * The column is unique, so the database catches the (vanishingly rare) collision.
 */
export function newLinkCode(): string {
  return randomBytes(8).toString('base64url').slice(0, 10);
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

/**
 * Normalise a Zapier webhook body. Zapier passes money as a dollar string ("19.00").
 * Returns null for a body without an order id or a valid, non-negative amount: the webhook
 * should answer 400 rather than record a made-up sale (an empty id would also make every later
 * id-less order look like a retry).
 */
export function saleFromZapier(body: Record<string, unknown>, creator_user_id: Uuid): Sale | null {
  const id = body.order_id ?? body.id;
  const order_id = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : '';
  const rawAmount = body.amount_cents ?? body.amount ?? body.price;
  if (!order_id || rawAmount === undefined || rawAmount === null || rawAmount === '') return null;
  const cents = body.amount_cents !== undefined
    ? Number(body.amount_cents)
    : Math.round(Number(String(rawAmount).replace(/[$,\s]/g, '')) * 100);
  if (!Number.isFinite(cents) || cents < 0 || !Number.isInteger(cents)) return null;
  return {
    order_id,
    creator_user_id,
    amount_cents: cents,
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
  // Resolve names before the deduplicating write: if a lookup throws, nothing is recorded and
  // Zapier's retry can still produce the thank-you.
  const friend = valid?.friend_id ? (await deps.name(valid.friend_id)).split(' ')[0] : null;
  const creator = valid?.friend_id ? (await deps.name(sale.creator_user_id)).split(' ')[0] : null;
  const fresh = await deps.recordSale(sale, valid?.id ?? null);
  if (!fresh || !valid || !valid.friend_id || !friend || !creator) return null;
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
