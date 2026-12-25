import { clarifyingQuestion, qualify } from "./qualifier.ts";
import { findPrice, loadPrices, type PriceList } from "./prices.ts";
import { buildClarifyDraft, buildQuoteDraft } from "./quote.ts";
import type { CalendarConnector, MailConnector } from "./connectors.ts";
import type { Store } from "./store.ts";
import type { Inquiry, Lead, Quote } from "./types.ts";
import { getSettings } from "./settings.ts";

export interface PipelineResult {
  lead: Lead;
  quote: Quote | null;
  clarifyDraft: string | null;
  alert: string | null;
}

/**
 * Core pipeline: inquiry -> qualify -> quote DRAFT (or one clarifying question)
 * -> hot alert. NEVER sends email. Sending happens only in approveQuote().
 */
export function processInquiry(store: Store, inquiry: Inquiry, prices: PriceList = loadPrices()): PipelineResult {
  const q = qualify(inquiry);
  const lead = store.upsertLead({
    name: inquiry.fromName, email: inquiry.fromEmail, project: q.projectType,
    serviceKey: q.serviceKey, budget: q.budget, timeline: q.timeline, city: q.city,
    language: q.language, score: q.score,
    status: q.missing.length ? "qualifying" : "new",
    threadId: inquiry.threadId, summary: q.summary,
  });

  let quote: Quote | null = null;
  let clarifyDraft: string | null = null;
  const price = findPrice(prices, q.serviceKey);
  if (price && q.missing.length === 0) {
    quote = store.createQuote({
      leadId: lead.id, amount: price.amount, currency: price.currency,
      serviceKey: price.key, draftText: buildQuoteDraft(lead, price, prices), status: "draft",
    });
    store.setLeadStatus(lead.id, "quoted");
  } else {
    const question = clarifyingQuestion(q);
    if (question) clarifyDraft = buildClarifyDraft(lead, question);
  }

  let alert: string | null = null;
  if (q.score === "hot" && getSettings(store).hotAlert) {
    alert = `🔥 Hot lead: ${lead.name} (${lead.email}) — ${q.summary}`;
    store.createAlert(lead.id, "hot-lead", alert);
  }
  return { lead: store.getLead(lead.id)!, quote, clarifyDraft, alert };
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
  return inquiries.filter((i) => !seen.has(i.threadId)).map((i) => processInquiry(store, i, prices));
}
