import { formatAmount, type PriceList } from "./prices.ts";
import type { Lead, PriceItem } from "./types.ts";

/** Professional English quote draft. Price comes only from the price list. */
export function buildQuoteDraft(lead: Lead, price: PriceItem, list: PriceList): string {
  const amount = formatAmount(price.amount, price.currency);
  return [
    `Hello ${lead.name},`,
    ``,
    `Thank you for getting in touch. Based on your requirements, the quote for a ${price.label.toLowerCase()} is ${amount}.`,
    `Terms: ${list.terms}.`,
    ``,
    `If this works for you, please let me know and I will share the next steps. I would be happy to answer any questions.`,
    ``,
    `Kind regards,`,
    `Muhammad Bilal Rasheed`,
    `muhammadbilalrasheed.online`,
  ].join("\n");
}

export function buildClarifyDraft(lead: Lead, question: string): string {
  return `Hello ${lead.name},\n\nThank you for your message. ${question}\n\nKind regards,\nMuhammad Bilal Rasheed`;
}
