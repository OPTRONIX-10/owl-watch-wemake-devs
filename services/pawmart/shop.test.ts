import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

type Entry = Record<string, any>;

async function startShop() {
  const entries: Entry[] = [];
  const server = createPawMart((entry) => entries.push(entry));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, path: string, body?: unknown) => {
    const text = typeof body === 'string' || body === undefined ? body : JSON.stringify(body);
    const response = await fetch(base + path, { method, body: text });
    return { status: response.status, body: (await response.json()) as any };
  };
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { send, entries, close };
}

test('lists the catalogue by page and category', async (t) => {
  const shop = await startShop();
  t.after(shop.close);

  const all = await shop.send('GET', '/products');
  const cats = await shop.send('GET', '/products?category=cat');

  assert.equal(all.body.items.length, 4);
  assert.equal(all.body.pages, 3);
  assert.deepEqual(cats.body.items.map((item: Entry) => item.sku), ['cat-tree', 'cat-wand', 'cat-litter']);
  assert.equal((await shop.send('GET', '/products/dog-bed')).body.price, 3999);
});

test('takes an order from a cart with a coupon', async (t) => {
  const shop = await startShop();
  t.after(shop.close);
  const cart = (await shop.send('POST', '/carts')).body;
  const items = `/carts/${cart.id}/items`;
  await shop.send('POST', items, { sku: 'dog-lead', quantity: 1 });
  await shop.send('POST', items, { sku: 'dog-lead', quantity: 1 });
  await shop.send('POST', items, { sku: 'cat-wand', quantity: 1 });
  await shop.send('PUT', `${items}/cat-wand`, { quantity: 0 });

  const coupon = await shop.send('POST', `/carts/${cart.id}/coupon`, { code: 'WOOF10' });
  const view = await shop.send('GET', `/carts/${cart.id}`);
  const quote = await shop.send('POST', '/shipping/quote', { cartId: cart.id, region: 'north' });
  const order = await shop.send('POST', '/orders', { cartId: cart.id, region: 'north' });
  const saved = await shop.send('GET', `/orders/${order.body.id}`);

  assert.deepEqual(coupon.body, { code: 'WOOF10', sku: 'dog-lead', saving: 260 });
  assert.equal(view.body.total, 2338);
  assert.deepEqual(quote.body, { region: 'north', price: 499, days: 2 });
  assert.equal(order.status, 201);
  assert.equal(order.body.total, 2837);
  assert.equal(saved.body.items, 2);
  assert.equal((await shop.send('GET', '/products/dog-lead')).body.stock, 38);
});

test('restocks a product', async (t) => {
  const shop = await startShop();
  t.after(shop.close);

  const restocked = await shop.send('PUT', '/products/dog-bed/stock', { stock: 25 });

  assert.equal(restocked.body.stock, 25);
  assert.equal((await shop.send('GET', '/products/dog-bed')).body.stock, 25);
});

test('ships large orders free', async (t) => {
  const shop = await startShop();
  t.after(shop.close);
  const cart = (await shop.send('POST', '/carts')).body;
  await shop.send('POST', `/carts/${cart.id}/items`, { sku: 'cat-tree', quantity: 1 });

  const order = await shop.send('POST', '/orders', { cartId: cart.id, region: 'west' });

  assert.equal(order.body.shipping, 0);
});

test('turns away bad requests without logging an error', async (t) => {
  const shop = await startShop();
  t.after(shop.close);
  const cart = (await shop.send('POST', '/carts')).body;
  const items = `/carts/${cart.id}/items`;
  const cases: [number, string, string, unknown?][] = [
    [404, 'GET', '/nowhere'],
    [404, 'GET', '/products/unicorn'],
    [404, 'GET', '/carts/missing'],
    [400, 'GET', '/products?page=zero'],
    [400, 'POST', items, 'not json'],
    [400, 'POST', items, '[1]'],
    [400, 'POST', items, { quantity: 1 }],
    [400, 'POST', items, { sku: 'dog-lead', quantity: 0.5 }],
    [413, 'POST', items, 'x'.repeat(20_000)],
    [409, 'POST', items, { sku: 'cat-tree', quantity: 100 }],
    [409, 'POST', '/orders', { cartId: cart.id, region: 'north' }],
  ];

  for (const [status, method, path, body] of cases) {
    assert.equal((await shop.send(method, path, body)).status, status, `${method} ${path}`);
  }
  assert.equal((await shop.send('POST', `/carts/${cart.id}/coupon`, { code: 'NOPE' })).status, 404);
  assert.equal(shop.entries.filter((entry) => entry.level === 'error').length, 0);
});

test('writes one log line for each request', async (t) => {
  const shop = await startShop();
  t.after(shop.close);

  await shop.send('GET', '/products/dog-bed');

  assert.equal(shop.entries.length, 1);
  const [line] = shop.entries;
  assert.equal(line.route, 'GET /products/:sku');
  assert.equal(line.status, 200);
  assert.ok(line.requestId);
});
