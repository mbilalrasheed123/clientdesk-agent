import { detectLanguage } from "./language.ts";
import type { Inquiry, Qualification } from "./types.ts";

const SERVICE_RULES: [RegExp, string, string][] = [
  [/\b(ecommerce|e-commerce|online store|shopify|woocommerce|store)\b/i, "ecommerce", "Ecommerce store"],
  [/\b(real estate|property|realtor|listings)\b/i, "real-estate-intl", "Real estate website"],
  [/\b(saas|web app|dashboard|portal|software|app banwani|application)\b/i, "saas", "Custom web app / SaaS"],
  [/\b(landing page|one page|single page)\b/i, "landing", "Landing page"],
  [/\b(custom website|custom design)\b/i, "custom", "Custom website"],
  [/\b(restaurant|clinic|salon|gym|coaching|business|company|website|site|web ?site)\b/i, "business", "Business website"],
];

function extractBudget(text: string): string | null {
  const m = text.match(/(?:budget|rs\.?|pkr|\$|usd)\s*[:\-]?\s*([\d,]+(?:\.\d+)?\s*(?:k|lakh|lac|thousand)?)/i)
    ?? text.match(/([\d,]+(?:\.\d+)?\s*(?:k|lakh|lac))\s*(?:budget|tak|range)?/i);
  return m ? m[0].trim() : null;
}
function extractTimeline(text: string): string | null {
  const m = text.match(/\b(\d+\s*(?:days?|weeks?|months?|din|haftay|mahinay)|urgent|asap|jaldi|is month|next month|agle mahine)\b/i);
  return m ? m[0] : null;
}
function extractCity(text: string): string | null {
  const m = text.match(/\b(?:in|from|city|sheher)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?)\b/);
  const known = text.match(/\b(Karachi|Lahore|Islamabad|Rawalpindi|Faisalabad|Multan|Peshawar|Quetta|Dubai|London|New York|Houston|Toronto|Sydney)\b/i);
  return known?.[0] ?? m?.[1] ?? null;
}

export function qualify(inquiry: Inquiry): Qualification {
  const text = `${inquiry.subject}\n${inquiry.body}`;
  const language = detectLanguage(text);
  let serviceKey: string | null = null;
  let projectType: string | null = null;
  for (const [re, key, label] of SERVICE_RULES) {
    if (re.test(text)) { serviceKey = key; projectType = label; break; }
  }
  const budget = extractBudget(text);
  const timeline = extractTimeline(text);
  const city = extractCity(text);
  const missing: string[] = [];
  if (!projectType) missing.push("project");
  if (!budget) missing.push("budget");
  if (!timeline) missing.push("timeline");
  const score = projectType && budget && timeline ? "hot"
    : projectType && (budget || timeline) ? "warm" : "cold";
  const summary = [
    projectType ?? "Project unclear",
    budget ? `budget ${budget}` : "budget not mentioned",
    timeline ? `timeline ${timeline}` : "timeline not mentioned",
    city ? `city ${city}` : null,
    `score ${score}`,
  ].filter(Boolean).join(", ");
  return { projectType, serviceKey, budget, timeline, city, language, score, missing, summary };
}

/** One clarifying question only — never three questions in one message. */
export function clarifyingQuestion(q: Qualification): string | null {
  const first = q.missing[0];
  if (!first) return null;
  const ur = q.language === "roman-urdu";
  if (first === "project") return ur ? "Ji, aapko kis type ki website chahiye — business website, online store, ya kuch aur?" : "Could you tell me what type of website you need — business website, online store, or something else?";
  if (first === "budget") return ur ? "Aapka budget range kya hai taake main sahi option suggest kar sakun?" : "What budget range are you working with, so I can suggest the right option?";
  return ur ? "Aapko website kab tak chahiye?" : "When do you need the website ready by?";
}
