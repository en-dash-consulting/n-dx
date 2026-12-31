/* THE SAMPLE SHOP'S OWN THINGS, so a request about one of them can be understood, and the change can be seen in it. */
export interface Good { name: string; price: number; kind: "loaf" | "bun" | "cake"; color: string; is: RegExp; say: string }
export const GOODS: Good[] = [
  { name: "Sourdough loaf", price: 7.5, kind: "loaf", color: "#c98d52", is: /sour ?dough/, say: "sourdough" },
  { name: "Butter croissant", price: 3.2, kind: "bun", color: "#dfa14f", is: /croiss?ants?/, say: "croissant" },
  { name: "Seeded rye", price: 8, kind: "loaf", color: "#8d5a38", is: /\brye\b/, say: "rye" },
  { name: "Lemon cake", price: 24, kind: "cake", color: "#f2d27a", is: /lemon cakes?/, say: "lemon cake" },
];
export const HEADING = "Baked this morning";
export const money = (n: number) => `$${n.toFixed(2)}`;
export type Prices = Record<string, number>;
export const PRICES: Prices = Object.fromEntries(GOODS.map((g) => [g.name, g.price]));
