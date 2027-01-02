import { formatAmount, type PriceList } from "./prices.ts";
import type { Inquiry, Qualification } from "./types.ts";

/**
 * Gemini through the Fly Sprites connector gateway.
 *
 * The Gemini API key lives in the Sprites connector (organization level),
 * never on the Sprite, in this repo, or in the frontend. From inside an
 * authorized Sprite we discover the connector via the gateway list endpoint
 * and call generateContent through the gateway; Fly attaches the stored
 * credential. No Authorization header is sent by this code.
 *
 * Env overrides (all optional):
 *   AI_MODE=gemini|mock        default gemini (falls back to rules on error)
 *   GEMINI_MODEL               default gemini-3.5-flash-lite
 *   GEMINI_GATEWAY_BASE_URL    skip discovery, use this gateway base URL
 *   SPRITES_GATEWAY_LIST_URL   discovery endpoint override
 */

export interface AiQualification {
  qualification: Qualification;
  quoteDraft: string | null;
  clarifyingQuestion: string | null;
  model: string;
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const LIST_URLS = [
  "https://api.sprites.dev/v1/gateway/list", // Sprites 1
  "http://sprite.internal/v1/gateway/list", // Sprites 2
];

let cachedBaseUrl: string | null = null;

export function aiMode(): string {
  return (process.env.AI_MODE ?? "gemini").toLowerCase();
}
export function aiModel(): string {
  return process.env.GEMINI_MODEL ?? DEFAULT_MODEL;
}

async function discoverGatewayBaseUrl(fetchFn: typeof fetch): Promise<string> {
  const override = process.env.GEMINI_GATEWAY_BASE_URL;
  if (override) return override.replace(/\/$/, "");
  if (cachedBaseUrl) return cachedBaseUrl;
  const urls = process.env.SPRITES_GATEWAY_LIST_URL
    ? [process.env.SPRITES_GATEWAY_LIST_URL]
    : LIST_URLS;
  let lastError = "gateway discovery failed";
  for (const url of urls) {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) { lastError = `gateway list ${res.status}`; continue; }
      const data: any = await res.json();
      const connections: any[] = Array.isArray(data?.connections) ? data.connections : [];
      const gemini = connections.find((c) => c?.provider === "gemini" && c?.gateway_base_url);
      if (gemini) {
        cachedBaseUrl = String(gemini.gateway_base_url).replace(/\/$/, "");
        return cachedBaseUrl;
      }
      lastError = "no Gemini connector granted to this Sprite";
    } catch (e: any) {
      lastError = e?.message ?? String(e);
    }
  }
  throw new Error(lastError);
}

function extractJson(text: string): any {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Gemini reply was not JSON");
  return JSON.parse(cleaned.slice(start, end + 1));
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null;

/**
 * Ask Gemini (via the Sprites connector) to qualify one inquiry and draft
 * the reply. Price is taken ONLY from the owner's price list: Gemini is
 * given the exact amount for the matched service and the draft is rejected
 * if it does not carry that exact amount.
 */
export async function qualifyWithGemini(
  inquiry: Inquiry,
  prices: PriceList,
  fetchFn: typeof fetch = fetch,
): Promise<AiQualification> {
  const baseUrl = await discoverGatewayBaseUrl(fetchFn);
  const model = aiModel();
  const catalog = prices.items
    .map((i) => `- ${i.key}: ${i.label} — ${formatAmount(i.amount, i.currency)}`)
    .join("\n");
  const prompt = [
    "You are ClientDesk, the inquiry agent for Muhammad Bilal Rasheed, a web designer/developer (muhammadbilalrasheed.online).",
    "Read the client inquiry and return ONLY a JSON object, no markdown, with exactly these fields:",
    '{"projectType":string|null,"serviceKey":string|null,"budget":string|null,"timeline":string|null,"city":string|null,"language":"roman-urdu"|"english","score":"hot"|"warm"|"cold","missing":string[],"summary":string,"quoteDraft":string|null,"clarifyingQuestion":string|null}',
    "",
    "Rules:",
    `- serviceKey must be one of these price-list keys or null:\n${catalog}`,
    `- Terms are: ${prices.terms}. Never invent a price, discount, timeline promise or feature.`,
    "- missing lists what is not stated among: project, budget, timeline.",
    "- score: hot = project + budget + timeline all stated; warm = project plus budget or timeline; cold otherwise.",
    "- language: roman-urdu if the inquiry is Roman Urdu, otherwise english. This records the inquiry language only; all summaries, quote drafts, and clarifying questions must be in professional English.",
    "- summary: one short sentence for the owner, in English.",
    "- quoteDraft: only when serviceKey is set AND missing is empty. A polite draft from Muhammad Bilal Rasheed to the client by name, referencing their actual project details, stating the EXACT price-list amount for that service and the terms, asking them to confirm the next step, signed 'Muhammad Bilal Rasheed' and 'muhammadbilalrasheed.online'. Otherwise null.",
    "- clarifyingQuestion: only when missing is non-empty; exactly ONE short question about the first missing item, in professional English. Otherwise null.",
    "",
    `Client name: ${inquiry.fromName}`,
    `Subject: ${inquiry.subject}`,
    `Message:\n${inquiry.body}`,
  ].join("\n");

  const res = await fetchFn(`${baseUrl}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1200, responseMimeType: "application/json" },
    }),
    signal: AbortSignal.timeout(60000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`Gemini gateway ${res.status}: ${data?.error?.message ?? "request failed"}`);
  }
  const text = (data?.candidates?.[0]?.content?.parts ?? [])
    .map((p: any) => p?.text ?? "").join("");
  if (!text) throw new Error("Gemini returned no text");
  const raw = extractJson(text);

  const serviceKey = prices.items.some((i) => i.key === raw.serviceKey) ? raw.serviceKey : null;
  const missing = (Array.isArray(raw.missing) ? raw.missing : [])
    .filter((m: unknown) => ["project", "budget", "timeline"].includes(m as string));
  const qualification: Qualification = {
    projectType: str(raw.projectType),
    serviceKey,
    budget: str(raw.budget),
    timeline: str(raw.timeline),
    city: str(raw.city),
    language: raw.language === "roman-urdu" ? "roman-urdu" : "english",
    score: ["hot", "warm", "cold"].includes(raw.score) ? raw.score : "cold",
    missing,
    summary: str(raw.summary) ?? "Inquiry qualified by Gemini.",
  };

  let quoteDraft: string | null = null;
  const price = prices.items.find((i) => i.key === serviceKey) ?? null;
  if (price && missing.length === 0 && typeof raw.quoteDraft === "string" && raw.quoteDraft.trim()) {
    const draft = raw.quoteDraft.trim();
    // Hard guard: the draft must carry the exact price-list amount.
    if (draft.includes(formatAmount(price.amount, price.currency))) quoteDraft = draft;
  }
  const clarifyingQuestion = missing.length && typeof raw.clarifyingQuestion === "string"
    ? raw.clarifyingQuestion.trim().slice(0, 300) || null
    : null;

  return { qualification, quoteDraft, clarifyingQuestion, model: data?.modelVersion ?? model };
}

export interface CampaignDraftInput {
  name?: string; company?: string; business?: string; city?: string;
  website?: string; source?: string; problem?: string;
}

/** One personalised professional-English campaign draft via Gemini.
 *  No price, discount, result, review, or feature claim may be invented. */
export async function campaignDraftWithGemini(
  contact: CampaignDraftInput, fetchFn: typeof fetch = fetch,
): Promise<{ subject: string; body: string; model: string }> {
  const baseUrl = await discoverGatewayBaseUrl(fetchFn);
  const model = aiModel();
  const prompt = [
    "Write one short, professional English outreach email from Muhammad Bilal Rasheed, web designer/developer (muhammadbilalrasheed.online).",
    "Return ONLY JSON: {\"subject\":string,\"body\":string}",
    "Personalise using only the contact facts below. Mention the business type and city naturally when provided. If a problem is provided, address that problem; otherwise use the general problem that customers cannot find clear services, prices, and contact details online.",
    "Do not invent a price, discount, timeline, client result, review, ranking, traffic number, or feature. Do not claim you visited a website unless a website is provided. Keep it under 130 words, polite, with one low-pressure question asking whether they would like a short plan. Sign as Muhammad Bilal Rasheed with muhammadbilalrasheed.online. Do not add an opt-out line; the system adds it.",
    `Name: ${contact.name || "there"}`,
    `Company: ${contact.company || contact.business || "your business"}`,
    `Business type: ${contact.business || "not provided"}`,
    `City: ${contact.city || "not provided"}`,
    `Website: ${contact.website || "none provided"}`,
    `Source: ${contact.source || "not provided"}`,
    `Known problem: ${contact.problem || "not provided"}`,
  ].join("\n");
  const res = await fetchFn(`${baseUrl}/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 700, responseMimeType: "application/json" } }),
    signal: AbortSignal.timeout(60000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Gemini gateway ${res.status}: ${data?.error?.message ?? "request failed"}`);
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("");
  const raw = extractJson(text);
  const subject = String(raw.subject ?? "").trim().slice(0, 160);
  const body = String(raw.body ?? "").trim();
  if (!subject || !body) throw new Error("Gemini campaign draft was empty");
  if (/(Rs\.?|PKR|\$|€|£)\s?\d|discount|guarantee|#1|number one/i.test(body))
    throw new Error("Gemini campaign draft contained an unapproved claim");
  return { subject, body, model: data?.modelVersion ?? model };
}
