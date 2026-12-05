import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getOfferings, ingestSale, linkCode, redirectTarget, saleFromZapier, syncOfferings, trackedLink } from './stan.ts';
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

test('sync then get_offerings: cheapest first, re-sync updates in place', async () => {
  const store = new MemStore();
  assert.equal(await syncOfferings('u_me', mockSource, store), 2);
  await syncOfferings('u_me', mockSource, store);
  assert.equal(store.rows.size, 2);
  const o = await getOfferings('u_me', store);
  assert.deepEqual(o.map((x) => x.title), ['Content Planner 2027', 'Brand Deals Workshop']);
  assert.match(o[0].id, /^[0-9a-f-]{36}$/);
});

test('link codes and redirects', () => {
  const code = linkCode('intro-1');
  assert.equal(code, linkCode('intro-1'));
  assert.notEqual(code, linkCode('intro-2'));
  assert.equal(trackedLink('https://stanos.app/', code), `https://stanos.app/r/${code}`);
  assert.equal(redirectTarget('https://stan.store/me/p/planner', code), `https://stan.store/me/p/planner?ref=${code}`);
});

function deps(): SaleDeps & { sales: Sale[] } {
  const sales: Sale[] = [];
  return {
    sales,
    async introByLinkCode(code) { return code === linkCode('intro-1') ? { id: 'intro-1', user_id: 'u_me', friend_id: 'priya' } : null; },
    async recordSale(s) { if (sales.some((x) => x.order_id === s.order_id)) return false; sales.push(s); return true; },
    async name(id) { return ({ priya: 'Priya Shah', u_me: 'Luke B' } as Record<string, string>)[id] ?? 'Someone'; },
  };
}

test('a sale through an intro link thanks the friend once', async () => {
  const d = deps();
  const sale = saleFromZapier({ order_id: 'o1', amount: '19.00', currency: 'cad', ref: linkCode('intro-1'), product_name: 'Content Planner 2027' }, 'u_me');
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
  assert.equal(await ingestSale(saleFromZapier({ order_id: 'a', amount: '5' }, 'u_me'), d), null);
  assert.equal(await ingestSale(saleFromZapier({ order_id: 'b', amount: '5', ref: 'zzzz' }, 'u_me'), d), null);
  assert.equal(await ingestSale(saleFromZapier({ order_id: 'c', amount: '5', ref: linkCode('intro-1') }, 'u_other'), d), null);
  assert.equal(d.sales.length, 3);
});
