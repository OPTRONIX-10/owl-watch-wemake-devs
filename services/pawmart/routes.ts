import { addItem, createCart, findCart, setQuantity, subtotalOf, viewCart } from './cart.ts';
import { findProduct, listProducts, setStock } from './catalogue.ts';
import { applyCoupon } from './coupons.ts';
import { requireText, requireWhole, type Body } from './http.ts';
import { describeOrder, placeOrder } from './orders.ts';
import { quoteShipping } from './shipping.ts';
import type { Store } from './store.ts';

export type Context = {
  store: Store;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Body;
};

export type Reply = { status: number; body: unknown };

type Route = { method: string; pattern: string; handle: (context: Context) => Reply };

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });

function getProducts({ store, query }: Context): Reply {
  const page = requireWhole(Number(query.get('page') ?? 1), 'page', 1, 1000);
  return ok(listProducts(store, query.get('category'), page));
}

function putStock({ store, params, body }: Context): Reply {
  return ok(setStock(store, params.sku, requireWhole(body.stock, 'stock', 0, 1000)));
}

function postItem({ store, params, body }: Context): Reply {
  const cart = findCart(store, params.cartId);
  addItem(store, cart, requireText(body.sku, 'sku'), requireWhole(body.quantity, 'quantity', 1, 100));
  return ok(viewCart(cart));
}

function putItem({ store, params, body }: Context): Reply {
  const cart = findCart(store, params.cartId);
  setQuantity(store, cart, params.sku, requireWhole(body.quantity, 'quantity', 0, 100));
  return ok(viewCart(cart));
}

function postCoupon({ store, params, body }: Context): Reply {
  return ok(applyCoupon(findCart(store, params.cartId), requireText(body.code, 'code')));
}

function postQuote({ store, body }: Context): Reply {
  const cart = findCart(store, requireText(body.cartId, 'cartId'));
  return ok(quoteShipping(requireText(body.region, 'region'), subtotalOf(cart.lines)));
}

function postOrder({ store, body }: Context): Reply {
  return created(placeOrder(store, requireText(body.cartId, 'cartId'), requireText(body.region, 'region')));
}

export const ROUTES: Route[] = [
  { method: 'GET', pattern: '/products', handle: getProducts },
  { method: 'GET', pattern: '/products/:sku', handle: ({ store, params }) => ok(findProduct(store, params.sku)) },
  { method: 'PUT', pattern: '/products/:sku/stock', handle: putStock },
  { method: 'POST', pattern: '/carts', handle: ({ store }) => created(viewCart(createCart(store))) },
  { method: 'GET', pattern: '/carts/:cartId', handle: ({ store, params }) => ok(viewCart(findCart(store, params.cartId))) },
  { method: 'POST', pattern: '/carts/:cartId/items', handle: postItem },
  { method: 'PUT', pattern: '/carts/:cartId/items/:sku', handle: putItem },
  { method: 'POST', pattern: '/carts/:cartId/coupon', handle: postCoupon },
  { method: 'POST', pattern: '/shipping/quote', handle: postQuote },
  { method: 'POST', pattern: '/orders', handle: postOrder },
  { method: 'GET', pattern: '/orders/:orderId', handle: ({ store, params }) => ok(describeOrder(store, params.orderId)) },
];

function matchPattern(pattern: string, path: string): Record<string, string> | undefined {
  const expected = pattern.split('/');
  const actual = path.split('/');
  if (expected.length !== actual.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    if (part.startsWith(':') && actual[index] !== '') params[part.slice(1)] = actual[index];
    else if (part !== actual[index]) return undefined;
  }
  return params;
}

export function findRoute(method: string, path: string) {
  for (const route of ROUTES) {
    if (route.method !== method) continue;
    const params = matchPattern(route.pattern, path);
    if (params) return { route, params };
  }
  return undefined;
}
