import { pick, type Random } from './random.ts';

export type Answer = { status: number; body: any };

export type Send = (method: string, path: string, body?: unknown) => Promise<Answer>;

export type Visit = { name: string; run: (send: Send, random: Random) => Promise<void> };

const SKUS = ['dog-lead', 'dog-bed', 'dog-chew', 'cat-tree', 'cat-wand', 'cat-litter', 'bird-swing', 'bird-seed'];
const CATEGORIES = ['dog', 'cat', 'bird', 'fish'];
const REGIONS = ['north', 'south', 'east', 'west'];
const COUPONS = ['WOOF10', 'TREAT20'];

async function stocked(send: Send, sku: string): Promise<void> {
  const product = await send('GET', `/products/${sku}`);
  if (product.body.stock < 5) await send('PUT', `/products/${sku}/stock`, { stock: 40 });
}

async function cartWith(send: Send, sku: string, quantity: number): Promise<string> {
  const cart = await send('POST', '/carts');
  await send('POST', `/carts/${cart.body.id}/items`, { sku, quantity });
  return cart.body.id;
}

async function browse(send: Send, random: Random): Promise<void> {
  await send('GET', `/products?page=${pick(random, [1, 2, 3])}`);
  await send('GET', `/products?category=${pick(random, CATEGORIES)}`);
  await send('GET', `/products/${pick(random, SKUS)}`);
}

async function buy(send: Send, random: Random): Promise<void> {
  const sku = pick(random, SKUS);
  await stocked(send, sku);
  const cartId = await cartWith(send, sku, 1);
  if (random() < 0.3) await send('PUT', `/carts/${cartId}/items/${sku}`, { quantity: 2 });
  if (random() < 0.3) await send('POST', `/carts/${cartId}/coupon`, { code: pick(random, COUPONS) });
  const region = pick(random, REGIONS);
  await send('POST', '/shipping/quote', { cartId, region });
  const order = await send('POST', '/orders', { cartId, region });
  await send('GET', `/orders/${order.body.id}`);
}

async function windowShop(send: Send, random: Random): Promise<void> {
  const sku = pick(random, SKUS);
  await stocked(send, sku);
  const cartId = await cartWith(send, sku, 1);
  await send('GET', `/carts/${cartId}`);
  await send('POST', '/shipping/quote', { cartId, region: pick(random, REGIONS) });
}

export const EVERYDAY_VISITS: Visit[] = [
  { name: 'browse', run: browse },
  { name: 'buy', run: buy },
  { name: 'window-shop', run: windowShop },
];

export const OCCASIONAL_VISITS: Visit[] = [
  {
    name: 'coupon-first',
    run: async (send, random) => {
      const cart = await send('POST', '/carts');
      await send('POST', `/carts/${cart.body.id}/coupon`, { code: pick(random, COUPONS) });
    },
  },
  {
    name: 'far-away',
    run: async (send, random) => {
      const cartId = await cartWith(send, 'bird-seed', 1);
      const region = pick(random, ['islands', 'central', 'overseas']);
      await send('POST', '/shipping/quote', { cartId, region });
    },
  },
  {
    name: 'two-shoppers',
    run: async (send, random) => {
      const sku = pick(random, SKUS);
      await send('PUT', `/products/${sku}/stock`, { stock: 1 });
      const first = await cartWith(send, sku, 1);
      const second = await cartWith(send, sku, 1);
      await send('POST', '/orders', { cartId: first, region: pick(random, REGIONS) });
      await send('POST', '/orders', { cartId: second, region: pick(random, REGIONS) });
    },
  },
  {
    name: 'change-of-mind',
    run: async (send) => {
      await stocked(send, 'cat-wand');
      const cartId = await cartWith(send, 'dog-chew', 1);
      await send('PUT', `/carts/${cartId}/items/cat-wand`, { quantity: 2 });
    },
  },
  {
    name: 'deep-browse',
    run: async (send, random) => {
      await send('GET', `/products?page=${pick(random, [4, 5, 9])}`);
    },
  },
  {
    name: 'old-order',
    run: async (send, random) => {
      await send('GET', `/orders/PM-${100 + Math.floor(random() * 800)}`);
    },
  },
];
