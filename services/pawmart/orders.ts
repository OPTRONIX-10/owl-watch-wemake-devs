import { findCart, subtotalOf } from './cart.ts';
import { findProduct } from './catalogue.ts';
import { discountFor } from './coupons.ts';
import { HttpError } from './http.ts';
import { quoteShipping } from './shipping.ts';
import type { Line, Order, Store } from './store.ts';

function reserveStock(store: Store, lines: Line[]): void {
  // Check every line before taking any stock, so a refused order changes nothing.
  for (const line of lines) {
    if (line.quantity > findProduct(store, line.sku).stock) throw new HttpError(409, `not enough ${line.sku} in stock`);
  }
  for (const line of lines) findProduct(store, line.sku).stock -= line.quantity;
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
  const order = store.orders.get(id) as Order;
  const items = order.lines.reduce((count, line) => count + line.quantity, 0);
  return { ...order, items };
}
