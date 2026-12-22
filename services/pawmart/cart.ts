import { randomUUID } from 'node:crypto';
import { findProduct } from './catalogue.ts';
import { discountFor } from './coupons.ts';
import { HttpError } from './http.ts';
import type { Cart, Line, Store } from './store.ts';

export function createCart(store: Store): Cart {
  const cart: Cart = { id: randomUUID(), lines: [] };
  store.carts.set(cart.id, cart);
  return cart;
}

export function findCart(store: Store, id: string): Cart {
  const cart = store.carts.get(id);
  if (!cart) throw new HttpError(404, `no cart ${id}`);
  return cart;
}

export function subtotalOf(lines: Line[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
}

export function viewCart(cart: Cart) {
  const subtotal = subtotalOf(cart.lines);
  const discount = discountFor(cart);
  return { ...cart, subtotal, discount, total: subtotal - discount };
}

function checkStock(store: Store, sku: string, quantity: number): void {
  if (quantity > findProduct(store, sku).stock) throw new HttpError(409, `not enough ${sku} in stock`);
}

export function addItem(store: Store, cart: Cart, sku: string, quantity: number): void {
  const product = findProduct(store, sku);
  const line = cart.lines.find((entry) => entry.sku === sku);
  const wanted = quantity + (line?.quantity ?? 0);
  checkStock(store, sku, wanted);
  if (line) line.quantity = wanted;
  else cart.lines.push({ sku, quantity: wanted, price: product.price });
}

export function setQuantity(store: Store, cart: Cart, sku: string, quantity: number): void {
  checkStock(store, sku, quantity);
  const line = cart.lines.find((entry) => entry.sku === sku);
  if (!line) throw new HttpError(404, `no ${sku} in cart ${cart.id}`);
  line.quantity = quantity;
  cart.lines = cart.lines.filter((entry) => entry.quantity > 0);
}
