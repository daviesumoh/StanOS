import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getOfferings, ingestSale, newLinkCode, redirectTarget, saleFromZapier, syncOfferings, trackedLink } from './stan.ts';
import type { Offering, OfferingSource, OfferingStore, Sale, SaleDeps } from './stan.ts';

const mockSource: OfferingSource = {
  async fetch() {
    return [
      { user_id: 'u_me', title: 'Brand Deals Workshop', type: 'booking', price_cents: 4500, currency: 'CAD', url: 'https://stan.store/me/p/workshop', source: 'stan' },
      { user_id: 'u_me', title: 'Content Planner 2027', type: 'product', price_cents: 1900, currency: 'CAD', url: 'https://stan.store/me/p/planner', source: 'stan' },
    ];
  },
};

class MemStore implements OfferingStore {
  rows = new Map<string, Offering>();
  async upsertOfferings(_: string, rows: Offering[]) { for (const r of rows) this.rows.set(r.id, r); }
  async listOfferings(user: string) { return [...this.rows.values()].filter((r) => r.user_id === user); }
}

const CODE = 'Abc123_xYz';

test('sync then get_offerings: cheapest first, re-sync updates in place', async () => {
  const store = new MemStore();
  assert.equal(await syncOfferings('u_me', mockSource, store), 2);
  await syncOfferings('u_me', mockSource, store);
  assert.equal(store.rows.size, 2);
  const o = await getOfferings('u_me', store);
  assert.deepEqual(o.map((x) => x.title), ['Content Planner 2027', 'Brand Deals Workshop']);
  assert.match(o[0].id, /^[0-9a-f-]{36}$/);
});

test('link codes are random, URL-safe and distinct; redirect carries ?ref', () => {
  const codes = new Set(Array.from({ length: 1000 }, newLinkCode));
  assert.equal(codes.size, 1000);
  for (const c of codes) assert.match(c, /^[A-Za-z0-9_-]{10}$/);
  assert.equal(trackedLink('https://stanos.app/', CODE), `https://stanos.app/r/${CODE}`);
  assert.equal(redirectTarget('https://stan.store/me/p/planner', CODE), `https://stan.store/me/p/planner?ref=${CODE}`);
});

function deps(over: Partial<SaleDeps> = {}): SaleDeps & { sales: Sale[] } {
  const sales: Sale[] = [];
  return {
    sales,
    async introByLinkCode(code) { return code === CODE ? { id: 'intro-1', user_id: 'u_me', friend_id: 'priya' } : null; },
    async recordSale(s) { if (sales.some((x) => x.order_id === s.order_id)) return false; sales.push(s); return true; },
    async name(id) { return ({ priya: 'Priya Shah', u_me: 'Luke B' } as Record<string, string>)[id] ?? 'Someone'; },
    ...over,
  };
}

test('a sale through an intro link thanks the friend once', async () => {
  const d = deps();
  const sale = saleFromZapier({ order_id: 'o1', amount: '19.00', currency: 'cad', ref: CODE, product_name: 'Content Planner 2027' }, 'u_me')!;
  assert.equal(sale.amount_cents, 1900);
  const t = await ingestSale(sale, d);
  assert.deepEqual(t, {
    intro_id: 'intro-1', friend_id: 'priya',
    text: 'Hey Priya, someone from the intro you made bought Content Planner 2027 (19 CAD). Luke says thank you!',
  });
  assert.equal(await ingestSale(sale, d), null, 'webhook retry: no second thank-you');
  assert.equal(d.sales.length, 1);
});

test('no link, unknown link, or another creator\'s link: recorded, nobody thanked', async () => {
  const d = deps();
  const s = (b: Record<string, unknown>, u = 'u_me') => saleFromZapier(b, u)!;
  assert.equal(await ingestSale(s({ order_id: 'a', amount: '5' }), d), null);
  assert.equal(await ingestSale(s({ order_id: 'b', amount: '5', ref: 'zzzz' }), d), null);
  assert.equal(await ingestSale(s({ order_id: 'c', amount: '5', ref: CODE }, 'u_other'), d), null);
  assert.equal(d.sales.length, 3);
});

test('fix 7: malformed webhook bodies are rejected, not recorded as made-up sales', () => {
  assert.equal(saleFromZapier({ amount: '19.00' }, 'u_me'), null, 'no order id');
  assert.equal(saleFromZapier({ order_id: '  ', amount: '19.00' }, 'u_me'), null, 'blank order id');
  assert.equal(saleFromZapier({ order_id: 'o1' }, 'u_me'), null, 'no amount');
  assert.equal(saleFromZapier({ order_id: 'o1', amount: 'abc' }, 'u_me'), null, 'non-numeric');
  assert.equal(saleFromZapier({ order_id: 'o1', amount: '-5.00' }, 'u_me'), null, 'negative');
  assert.equal(saleFromZapier({ order_id: 'o1', amount_cents: 12.5 }, 'u_me'), null, 'fractional cents');
  assert.equal(saleFromZapier({ order_id: 'o1', amount: '$1,299.00' }, 'u_me')!.amount_cents, 129900);
  assert.equal(saleFromZapier({ id: 42, amount: '0' }, 'u_me')!.order_id, '42', 'free orders and numeric ids are fine');
});

test('fix 8: a failed name lookup records nothing, so the retry still thanks the friend', async () => {
  let fail = true;
  const d = deps({
    async name(id) {
      if (fail) throw new Error('db timeout');
      return ({ priya: 'Priya Shah', u_me: 'Luke B' } as Record<string, string>)[id] ?? 'Someone';
    },
  });
  const sale = saleFromZapier({ order_id: 'o9', amount: '19.00', ref: CODE }, 'u_me')!;
  await assert.rejects(ingestSale(sale, d));
  assert.equal(d.sales.length, 0);
  fail = false;
  const t = await ingestSale(sale, d);
  assert.equal(t?.friend_id, 'priya');
});
