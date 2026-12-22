import { findCart, subtotalOf } from './cart.ts';
import { findProduct } from './catalogue.ts';
import { discountFor } from './coupons.ts';
import { HttpError } from './http.ts';
import { quoteShipping } from './shipping.ts';
import type { Line, Order, Store } from './store.ts';

function reserveStock(store: Store, lines: Line[]): void {
  for (const line of lines) {
    const product = findProduct(store, line.sku);
    product.stock -= line.quantity;
    if (product.stock < 0) throw new Error(`stock for ${line.sku} fell to ${product.stock}`);
  }
}

export function placeOrder(store: Store, cartId: string, region: string): Order {
  const cart = findCart(store, cartId);
  if (cart.lines.length === 0) throw new HttpError(409, 'the cart is empty');
  const subtotal = subtotalOf(cart.lines);
  const discount = discountFor(cart);
  const shipping = quoteShipping(region, subtotal - discount).price;
  reserveStock(store, cart.lines);
  store.lastOrderNumber += 1;
  const order: Order = {
    id: `PM-${store.lastOrderNumber}`,
    lines: cart.lines,
    region,
    discount,
    shipping,
    total: subtotal - discount + shipping,
  };
  store.orders.set(order.id, order);
  store.carts.delete(cart.id);
  return order;
}

export function describeOrder(store: Store, id: string) {
  const order = store.orders.get(id);
  if (!order) throw new HttpError(404, `no order ${id}`);
  const items = order.lines.reduce((count, line) => count + line.quantity, 0);
  return { ...order, items };
}
