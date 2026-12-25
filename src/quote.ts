import { formatAmount, type PriceList } from "./prices.ts";
import type { Lead, PriceItem } from "./types.ts";

/** Quote draft text — price ONLY from price list, never invented. Draft only; approval gate sends. */
export function buildQuoteDraft(lead: Lead, price: PriceItem, list: PriceList): string {
  const amount = formatAmount(price.amount, price.currency);
  if (lead.language === "roman-urdu") {
    return [
      `Assalamualaikum ${lead.name},`,
      ``,
      `Shukriya rabta karne ke liye. Aapki requirement ke hisaab se ${price.label} ka quote ${amount} hai.`,
      `Terms: ${list.terms}.`,
      ``,
      `Agar ye theek lage to bata dein, main agla step share kar deta hon. Koi sawal ho to pooch lein.`,
      ``,
      `Muhammad Bilal Rasheed`,
      `muhammadbilalrasheed.online`,
    ].join("\n");
  }
  return [
    `Hello ${lead.name},`,
    ``,
    `Thanks for getting in touch. Based on your requirement, the quote for a ${price.label.toLowerCase()} is ${amount}.`,
    `Terms: ${list.terms}.`,
    ``,
    `If that works for you, let me know and I will share the next step. Happy to answer any questions.`,
    ``,
    `Muhammad Bilal Rasheed`,
    `muhammadbilalrasheed.online`,
  ].join("\n");
}

export function buildClarifyDraft(lead: Lead, question: string): string {
  return lead.language === "roman-urdu"
    ? `Assalamualaikum ${lead.name},\n\nShukriya message ke liye. ${question}\n\nMuhammad Bilal Rasheed`
    : `Hello ${lead.name},\n\nThanks for your message. ${question}\n\nMuhammad Bilal Rasheed`;
}
