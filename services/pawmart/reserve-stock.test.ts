import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

test('refuses an order for more than is in stock and leaves the stock alone', async (t) => {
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
  // Both carts fill up while all 15 dog beds are still in stock.
  const first = (await send('POST', '/carts')).body;
  const second = (await send('POST', '/carts')).body;
  await send('POST', `/carts/${first.id}/items`, { sku: 'dog-bed', quantity: 15 });
  await send('POST', `/carts/${second.id}/items`, { sku: 'dog-bed', quantity: 1 });
  const sold = await send('POST', '/orders', { cartId: first.id, region: 'north' });
  assert.equal(sold.status, 201);

  const refused = await send('POST', '/orders', { cartId: second.id, region: 'north' });

  assert.equal(refused.status, 409);
  assert.equal((await send('GET', '/products/dog-bed')).body.stock, 0);
});
