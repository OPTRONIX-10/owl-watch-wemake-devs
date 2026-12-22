import { HttpError } from './http.ts';
import type { Cart, Line } from './store.ts';

const PERCENT_OFF = new Map([
  ['WOOF10', 10],
  ['TREAT20', 20],
]);

function lineTotal(line: Line): number {
  return line.price * line.quantity;
}

export function discountFor(cart: Cart): number {
  const percent = PERCENT_OFF.get(cart.coupon ?? '') ?? 0;
  const dearest = Math.max(0, ...cart.lines.map(lineTotal));
  return Math.round((dearest * percent) / 100);
}

export function applyCoupon(cart: Cart, code: string) {
  const percent = PERCENT_OFF.get(code);
  if (!percent) throw new HttpError(404, `no coupon ${code}`);
  const dearest = cart.lines.reduce((best, line) => (lineTotal(line) > lineTotal(best) ? line : best));
  cart.coupon = code;
  return { code, sku: dearest.sku, saving: Math.round((lineTotal(dearest) * percent) / 100) };
}
