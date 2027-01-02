import { clarifyingQuestion, qualify } from "./qualifier.ts";
import { findPrice, loadPrices, type PriceList } from "./prices.ts";
import { buildClarifyDraft, buildQuoteDraft } from "./quote.ts";
import type { CalendarConnector, MailConnector } from "./connectors.ts";
import type { Store } from "./store.ts";
import type { Inquiry, Lead, Quote } from "./types.ts";
import { getSettings } from "./settings.ts";
import { checkSpam, type SpamResult } from "./spam.ts";
import { kbSnippet, searchKb } from "./kb.ts";
import { findTemplate, leadVars, renderTemplate } from "./templates.ts";
import { notifyHotLead } from "./alerts.ts";
import { formatAmount } from "./prices.ts";
import { aiMode, qualifyWithGemini, type AiQualification } from "./gemini.ts";

export interface PipelineResult {
  lead: Lead;
  quote: Quote | null;
  clarifyDraft: string | null;
  alert: string | null;
  spam: SpamResult;
  returningClient: boolean;
  previousLeads: number;
  kbUsed: string[];
  emailAlertSent?: boolean;
  ai: { used: boolean; provider: string; model: string | null; draftSource: "gemini" | "template" | null; fallbackReason?: string };
}

/**
 * Core pipeline: inquiry -> qualify -> quote DRAFT (or one clarifying question)
 * -> hot alert. NEVER sends email. Sending happens only in approveQuote().
 */
export function processInquiry(store: Store, inquiry: Inquiry, prices: PriceList = loadPrices()): PipelineResult {
  return processWithQualification(store, inquiry, prices, null, "rule-based (AI_MODE=mock or sync path)");
}

/**
 * AI path used by the live API: Gemini qualifies + drafts through the Fly
 * Sprites connector gateway (key never on the Sprite). Any gateway/model
 * failure falls back to the rule-based qualifier so an inquiry is never
 * lost, and the result says honestly which path ran.
 */
export async function processInquiryAI(store: Store, inquiry: Inquiry, prices: PriceList = loadPrices()): Promise<PipelineResult> {
  if (aiMode() === "mock") return processInquiry(store, inquiry, prices);
  try {
    const ai = await qualifyWithGemini(inquiry, prices);
    return processWithQualification(store, inquiry, prices, ai, undefined);
  } catch (e: any) {
    return processWithQualification(store, inquiry, prices, null, e?.message ?? String(e));
  }
}

function processWithQualification(
  store: Store, inquiry: Inquiry, prices: PriceList,
  ai: AiQualification | null, fallbackReason: string | undefined,
): PipelineResult {
  const settings = getSettings(store);
  const spam = settings.spamFilter ? checkSpam(inquiry) : { isSpam: false, score: 0, reasons: [] };
  const q = ai?.qualification ?? qualify(inquiry);
  const aiInfo: PipelineResult["ai"] = ai
    ? { used: true, provider: "Google Gemini via Sprites connector", model: ai.model, draftSource: null }
    : { used: false, provider: "rule-based fallback", model: null, draftSource: null, fallbackReason };
  const prior = store.leadsByEmail(inquiry.fromEmail).filter((l) => l.threadId !== inquiry.threadId);
  const returningClient = prior.length > 0;
  const lead = store.upsertLead({
    name: inquiry.fromName, email: inquiry.fromEmail, project: q.projectType,
    serviceKey: q.serviceKey, budget: q.budget, timeline: q.timeline, city: q.city,
    language: q.language, score: q.score,
    status: spam.isSpam ? "spam" : q.missing.length ? "qualifying" : "new",
    threadId: inquiry.threadId,
    summary: returningClient ? `Returning client (${prior.length} previous). ${q.summary}` : q.summary,
  });
  store.recordEvent(lead.email, lead.id, spam.isSpam ? "spam_filtered" : "inquiry_received",
    spam.isSpam ? `Spam filtered (${spam.reasons.join(", ")}): ${inquiry.subject}`
      : `Inquiry: ${inquiry.subject} — ${q.summary} [${ai ? `Gemini via Sprites connector, model ${ai.model}` : "rule-based fallback"}]`);

  if (spam.isSpam) {
    store.setLeadStatus(lead.id, "spam");
    return { lead: store.getLead(lead.id)!, quote: null, clarifyDraft: null, alert: null, spam, returningClient, previousLeads: prior.length, kbUsed: [], ai: aiInfo };
  }

  const kb = searchKb(store, `${inquiry.subject} ${inquiry.body} ${q.projectType ?? ""}`);
  const kbUsed = kb.map((e) => e.title);
  let quote: Quote | null = null;
  let clarifyDraft: string | null = null;
  const price = findPrice(prices, q.serviceKey);
  if (price && q.missing.length === 0) {
    let draftText: string;
    if (ai?.quoteDraft) {
      draftText = ai.quoteDraft;
      aiInfo.draftSource = "gemini";
    } else {
      const tpl = findTemplate(store, "quote", "english");
      draftText = tpl
        ? renderTemplate(tpl.body, leadVars(lead, { service: price.label.toLowerCase(), amount: formatAmount(price.amount, price.currency), terms: prices.terms }))
        : buildQuoteDraft(lead, price, prices);
      aiInfo.draftSource = "template";
      const snippet = kbSnippet(kb.filter((e) => !/prices/i.test(e.title)), 220);
      if (snippet) draftText += `\n\n${snippet}`;
    }
    quote = store.createQuote({
      leadId: lead.id, amount: price.amount, currency: price.currency,
      serviceKey: price.key, draftText, status: "draft",
    });
    store.setLeadStatus(lead.id, "quoted");
    store.recordEvent(lead.email, lead.id, "quote_created",
      `Quote draft #${quote.id}: ${formatAmount(price.amount, price.currency)} (draft: ${aiInfo.draftSource}${ai ? `, Gemini model ${ai.model}` : ""})`);
  } else {
    const question = ai?.clarifyingQuestion ?? clarifyingQuestion(q);
    if (question) {
      const tpl = findTemplate(store, "clarify", lead.language);
      clarifyDraft = tpl ? renderTemplate(tpl.body, leadVars(lead, { question })) : buildClarifyDraft(lead, question);
      const snippet = kbSnippet(kb, 200).replace(/\?/g, ".");
      if (snippet) clarifyDraft += `\n\n${snippet}`;
    }
  }

  let alert: string | null = null;
  if (q.score === "hot" && settings.hotAlert) {
    alert = `🔥 Hot lead: ${lead.name} (${lead.email}) — ${q.summary}${returningClient ? " — returning client" : ""}`;
    store.createAlert(lead.id, "hot-lead", alert);
  }
  return { lead: store.getLead(lead.id)!, quote, clarifyDraft, alert, spam, returningClient, previousLeads: prior.length, kbUsed, ai: aiInfo };
}

/** Approval gate: the ONLY path that sends email. Requires explicit approve. */
export async function approveQuote(
  store: Store, mail: MailConnector, calendar: CalendarConnector, quoteId: number,
): Promise<{ quote: Quote; followupTitle: string }> {
  const quote = store.getQuote(quoteId);
  if (!quote) throw new Error("quote not found");
  if (quote.status === "sent") throw new Error("quote already sent");
  if (quote.status === "rejected") throw new Error("quote rejected — cannot send");
  const lead = store.getLead(quote.leadId);
  if (!lead) throw new Error("lead not found");

  store.updateQuote(quoteId, { status: "approved" });
  try { await mail.sendEmail(lead.email, `Quote: ${lead.project ?? "Website"} — Muhammad Bilal Rasheed`, quote.draftText, lead.threadId); } catch (e) { store.updateQuote(quoteId, { status: "draft" }); throw e; }
  const sent = store.updateQuote(quoteId, { status: "sent" })!;
  store.setLeadStatus(lead.id, "sent");
  store.recordEvent(lead.email, lead.id, "quote_sent", `Quote #${quoteId} approved and sent`);

  const due = new Date(Date.now() + getSettings(store).followupDays * 24 * 3600 * 1000);
  const title = `Follow up: ${lead.name} — ${lead.project ?? "project"}`;
  let eventId: string | null = null;
  try {
    const ev = await calendar.createEvent(title, due.toISOString(), lead.summary);
    eventId = ev.eventId;
  } catch { /* calendar optional; followup record still created */ }
  store.createFollowup({ leadId: lead.id, calendarEventId: eventId, dueAt: due.toISOString(), title, done: false });
  return { quote: sent, followupTitle: title };
}

export function rejectQuote(store: Store, quoteId: number): Quote {
  const quote = store.getQuote(quoteId);
  if (!quote) throw new Error("quote not found");
  if (quote.status === "sent") throw new Error("already sent — cannot reject");
  const updated = store.updateQuote(quoteId, { status: "rejected" })!;
  store.setLeadStatus(quote.leadId, "rejected");
  const rejLead = store.getLead(quote.leadId);
  if (rejLead) store.recordEvent(rejLead.email, rejLead.id, "quote_rejected", `Quote #${quoteId} rejected`);
  return updated;
}

export function editQuote(store: Store, quoteId: number, draftText: string): Quote {
  const quote = store.getQuote(quoteId);
  if (!quote) throw new Error("quote not found");
  if (quote.status === "sent") throw new Error("already sent — cannot edit");
  return store.updateQuote(quoteId, { draftText, status: "draft" })!;
}

/** Watcher: poll connector inbox, process new threads only. */
export async function watchOnce(store: Store, mail: MailConnector, prices?: PriceList): Promise<PipelineResult[]> {
  const inquiries = await mail.listInquiries();
  const seen = new Set(store.listLeads().map((l) => l.threadId));
  const results: PipelineResult[] = [];
  for (const i of inquiries.filter((x) => !seen.has(x.threadId))) {
    const r = await processInquiryAI(store, i, prices);
    r.emailAlertSent = await notifyHotLead(store, mail, r);
    results.push(r);
  }
  return results;
}

/** Reminder approval gate: reminder drafts also never send without explicit approve. */
export async function approveReminder(store: Store, mail: MailConnector, reminderId: number) {
  const reminder = store.getReminder(reminderId);
  if (!reminder) throw new Error("reminder not found");
  if (reminder.status === "sent") throw new Error("reminder already sent");
  if (reminder.status === "rejected") throw new Error("reminder rejected — cannot send");
  const lead = store.getLead(reminder.leadId);
  if (!lead) throw new Error("lead not found");
  await mail.sendEmail(lead.email, `Follow-up: ${lead.project ?? "your project"} — Muhammad Bilal Rasheed`, reminder.body, lead.threadId);
  const sent = store.updateReminder(reminderId, { status: "sent" })!;
  store.completeFollowup(reminder.followupId);
  store.recordEvent(lead.email, lead.id, "reminder_sent", `No-reply reminder #${reminderId} approved and sent`);
  return sent;
}

export function rejectReminder(store: Store, reminderId: number) {
  const reminder = store.getReminder(reminderId);
  if (!reminder) throw new Error("reminder not found");
  if (reminder.status === "sent") throw new Error("already sent — cannot reject");
  return store.updateReminder(reminderId, { status: "rejected" })!;
}
