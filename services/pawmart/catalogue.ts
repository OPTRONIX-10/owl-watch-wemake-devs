import { HttpError } from './http.ts';
import type { Product, Store } from './store.ts';

const PAGE_SIZE = 4;

export function findProduct(store: Store, sku: string): Product {
  const product = store.products.get(sku);
  if (!product) throw new HttpError(404, `no product ${sku}`);
  return product;
}

export function listProducts(store: Store, category: string | null, page: number) {
  const all = [...store.products.values()];
  const matching = category ? all.filter((product) => product.category === category) : all;
  const items = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return {
    items,
    page,
    pages: Math.ceil(matching.length / PAGE_SIZE),
    showing: `${items[0].name} to ${items[items.length - 1].name}`,
  };
}

export function setStock(store: Store, sku: string, stock: number): Product {
  const product = findProduct(store, sku);
  product.stock = stock;
  return product;
}
