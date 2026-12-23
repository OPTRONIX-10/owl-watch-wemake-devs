import { HttpError } from './http.ts';

type Rate = { price: number; days: number };

const FREE_FROM = 5000;

const RATES = new Map<string, Rate>([
  ['north', { price: 499, days: 2 }],
  ['south', { price: 599, days: 3 }],
  ['east', { price: 549, days: 3 }],
  ['west', { price: 699, days: 4 }],
]);

export function quoteShipping(region: string, subtotal: number) {
  const rate = RATES.get(region);
  if (!rate) throw new HttpError(400, `unknown region: ${region}`);
  const price = subtotal >= FREE_FROM ? 0 : rate.price;
  return { region, price, days: rate.days };
}
