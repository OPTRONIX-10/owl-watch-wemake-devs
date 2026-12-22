export type Product = {
  sku: string;
  name: string;
  category: string;
  price: number;
  stock: number;
};

export type Line = { sku: string; quantity: number; price: number };

export type Cart = { id: string; lines: Line[]; coupon?: string };

export type Order = {
  id: string;
  lines: Line[];
  region: string;
  discount: number;
  shipping: number;
  total: number;
};

export type Store = {
  products: Map<string, Product>;
  carts: Map<string, Cart>;
  orders: Map<string, Order>;
  lastOrderNumber: number;
};

const CATALOGUE: Product[] = [
  { sku: 'dog-lead', name: 'Rope Dog Lead', category: 'dog', price: 1299, stock: 40 },
  { sku: 'dog-bed', name: 'Donut Dog Bed', category: 'dog', price: 3999, stock: 15 },
  { sku: 'dog-chew', name: 'Antler Chew', category: 'dog', price: 899, stock: 60 },
  { sku: 'cat-tree', name: 'Three-Tier Cat Tree', category: 'cat', price: 6499, stock: 8 },
  { sku: 'cat-wand', name: 'Feather Wand', category: 'cat', price: 549, stock: 80 },
  { sku: 'cat-litter', name: 'Clumping Litter 10kg', category: 'cat', price: 1499, stock: 30 },
  { sku: 'bird-swing', name: 'Wooden Bird Swing', category: 'bird', price: 699, stock: 25 },
  { sku: 'bird-seed', name: 'Seed Mix 2kg', category: 'bird', price: 999, stock: 50 },
  { sku: 'fish-filter', name: 'Quiet Tank Filter', category: 'fish', price: 2799, stock: 12 },
  { sku: 'fish-flakes', name: 'Tropical Flakes', category: 'fish', price: 449, stock: 70 },
];

export function createStore(): Store {
  return {
    products: new Map(CATALOGUE.map((product) => [product.sku, { ...product }])),
    carts: new Map(),
    orders: new Map(),
    lastOrderNumber: 1000,
  };
}
