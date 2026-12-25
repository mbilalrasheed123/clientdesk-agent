import { readFileSync } from "node:fs";
import type { PriceItem } from "./types.ts";

export interface PriceList { terms: string; items: PriceItem[] }

const DEFAULT: PriceList = {
  terms: "50% advance / 50% launch",
  items: [
    { key: "landing", label: "Landing page", amount: 15000, currency: "PKR" },
    { key: "business", label: "Business website", amount: 40000, currency: "PKR" },
    { key: "custom", label: "Custom website", amount: 95000, currency: "PKR" },
    { key: "ecommerce", label: "Ecommerce store", amount: 110000, currency: "PKR" },
    { key: "real-estate-intl", label: "Real estate website (international)", amount: 1950, currency: "USD" },
    { key: "saas", label: "Custom web app / SaaS", amount: 210000, currency: "PKR" },
  ],
};

export function loadPrices(path = new URL("../data/price-list.json", import.meta.url).pathname): PriceList {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (Array.isArray(raw.items) && raw.items.length) return raw as PriceList;
  } catch { /* fall through to default */ }
  return DEFAULT;
}

export function findPrice(list: PriceList, key: string | null): PriceItem | null {
  if (!key) return null;
  return list.items.find((i) => i.key === key) ?? null;
}

export function formatAmount(amount: number, currency: string): string {
  return currency === "USD" ? `$${amount.toLocaleString("en-US")}` : `Rs ${amount.toLocaleString("en-US")}`;
}
