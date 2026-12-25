import type { Inquiry } from "./types.ts";

export interface SpamResult { isSpam: boolean; score: number; reasons: string[] }

const RULES: [RegExp, number, string][] = [
  [/\b(crypto|bitcoin investment|forex signals|binary options)\b/i, 3, "crypto/investment pitch"],
  [/\b(lottery|you (have )?won|claim your prize|free money|make money fast)\b/i, 3, "prize/free-money pitch"],
  [/\b(viagra|cialis|pharmacy pills)\b/i, 3, "pharma spam"],
  [/\b(guaranteed (first|#1|top) (page|ranking)|buy backlinks|cheap backlinks|seo package offer)\b/i, 3, "SEO/backlink spam"],
  [/\b(dear sir\/madam|kindly revert|business proposal from|inheritance fund|bank account details)\b/i, 2, "generic scam phrasing"],
  [/\bunsubscribe\b/i, 2, "bulk-mail unsubscribe footer"],
  [/\b(act now|limited time offer|100% free|risk[- ]free)\b/i, 1, "pressure-sales phrasing"],
  [/\b(click here|visit our website to claim)\b/i, 1, "click-bait phrasing"],
];

/** Lightweight spam filter: weighted rules, threshold 3. Legit inquiries mentioning one weak phrase pass. */
export function checkSpam(inquiry: Inquiry): SpamResult {
  const text = `${inquiry.subject}\n${inquiry.body}`;
  let score = 0;
  const reasons: string[] = [];
  for (const [re, weight, reason] of RULES) {
    if (re.test(text)) { score += weight; reasons.push(reason); }
  }
  const links = (text.match(/https?:\/\/|www\./gi) ?? []).length;
  if (links >= 3) { score += 2; reasons.push(`${links} links`); }
  else if (links === 2) { score += 1; reasons.push("2 links"); }
  if (/^(no-?reply|noreply|mailer-daemon|postmaster)@/i.test(inquiry.fromEmail)) {
    score += 2; reasons.push("no-reply sender");
  }
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length > 40 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.8) {
    score += 1; reasons.push("mostly ALL CAPS");
  }
  return { isSpam: score >= 3, score, reasons };
}
