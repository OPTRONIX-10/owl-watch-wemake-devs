import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

test('refuses an order when the stock has sold since the cart was filled', async (t) => {
  const server = createPawMart(() => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const cartWithWand = async () => {
    const cart = (await send('POST', '/carts')).body;
    await send('POST', `/carts/${cart.id}/items`, { sku: 'cat-wand', quantity: 1 });
    return cart.id as string;
  };

  await send('PUT', '/products/cat-wand/stock', { stock: 1 });
  const first = await cartWithWand();
  const second = await cartWithWand();
  const taken = await send('POST', '/orders', { cartId: first, region: 'north' });
  const refused = await send('POST', '/orders', { cartId: second, region: 'north' });

  assert.equal(taken.status, 201);
  assert.equal(refused.status, 409);
  assert.equal((await send('GET', '/products/cat-wand')).body.stock, 0);
});
