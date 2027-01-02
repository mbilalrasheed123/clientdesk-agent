import type { MailConnector } from "./connectors.ts";
import type { Store } from "./store.ts";
import type { Campaign, CampaignRecipient, CampaignRecipientInput } from "./types.ts";
import { aiMode, campaignDraftWithGemini } from "./gemini.ts";

/**
 * Email-list campaigns (Ho feature, 2027-01-01): Ho provides a list, agent
 * prepares personalised drafts, NOTHING sends without Ho approving the
 * campaign, sending is paced/rate-limited, every mail carries an opt-out
 * line, and a reply turns the recipient into a normal lead.
 */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const OPT_OUT_LINE =
  "If you would prefer not to receive emails like this, reply with \"STOP\" and we will not contact you again.";

export interface ImportResult {
  valid: CampaignRecipientInput[];
  duplicates: string[];
  invalid: string[];
  optedOut: string[];
}

function clean(v: unknown): string { return String(v ?? "").trim(); }

/** Parse CSV (header optional: email,name,company,business,city) or a pasted
 *  list (one per line: "Name <email>", "email, Name, Company", or bare email). */
export function parseRecipientList(text: string): CampaignRecipientInput[] {
  const rows: CampaignRecipientInput[] = [];
  const lines = String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let header: string[] | null = null;
  for (const line of lines) {
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const lower = cells.map((c) => c.toLowerCase());
    if (!header && lower.includes("email")) { header = lower; continue; }
    if (header) {
      const get = (k: string) => { const i = header!.indexOf(k); return i >= 0 ? cells[i] ?? "" : ""; };
      rows.push({ email: get("email"), name: get("name"), company: get("company"), business: get("business") || get("niche"), city: get("city"), website: get("website"), source: get("source"), problem: get("problem") || get("notes") });
      continue;
    }
    const angle = line.match(/^(.*?)<\s*([^>\s]+)\s*>$/);
    if (angle) { rows.push({ email: angle[2], name: angle[1].trim().replace(/,$/, "") }); continue; }
    const emailCell = cells.findIndex((c) => c.includes("@"));
    if (emailCell >= 0) {
      const rest = cells.filter((_, i) => i !== emailCell);
      rows.push({ email: cells[emailCell], name: rest[0] ?? "", company: rest[1] ?? "", business: rest[2] ?? "", city: rest[3] ?? "", website: rest[4] ?? "", source: rest[5] ?? "", problem: rest[6] ?? "" });
    } else rows.push({ email: line });
  }
  return rows;
}

export function validateRecipients(
  inputs: CampaignRecipientInput[], optedOutEmails: Set<string> = new Set(),
): ImportResult {
  const seen = new Set<string>(); const out: ImportResult = { valid: [], duplicates: [], invalid: [], optedOut: [] };
  for (const r of inputs) {
    const email = clean(r.email).toLowerCase();
    if (!EMAIL_RE.test(email)) { out.invalid.push(clean(r.email) || "(empty)"); continue; }
    if (seen.has(email)) { out.duplicates.push(email); continue; }
    seen.add(email);
    if (optedOutEmails.has(email)) { out.optedOut.push(email); continue; }
    out.valid.push({ email, name: clean(r.name), company: clean(r.company), business: clean(r.business), city: clean(r.city), website: clean(r.website), source: clean(r.source), problem: clean(r.problem) });
  }
  return out;
}

export function renderCampaignText(template: string, r: CampaignRecipientInput): string {
  const first = clean(r.name).split(/\s+/)[0] || "there";
  return template
    .replaceAll("{{name}}", clean(r.name) || first)
    .replaceAll("{{firstName}}", first)
    .replaceAll("{{company}}", clean(r.company) || clean(r.business) || "your business")
    .replaceAll("{{business}}", clean(r.business) || clean(r.company) || "your business")
    .replaceAll("{{city}}", clean(r.city))
    .replaceAll("{{email}}", clean(r.email).toLowerCase())
    .replaceAll("{{website}}", clean(r.website))
    .replaceAll("{{source}}", clean(r.source))
    .replaceAll("{{problem}}", clean(r.problem));
}

export function personalisedDraft(subject: string, bodyTemplate: string, r: CampaignRecipientInput) {
  let body = renderCampaignText(bodyTemplate, r).trim();
  if (!/STOP|unsubscribe|opt.?out/i.test(body)) body += `\n\n—\n${OPT_OUT_LINE}`;
  return { subject: renderCampaignText(subject, r), body };
}

export const DEFAULT_CAMPAIGN_SUBJECT = "A website idea for {{company}}";
export const DEFAULT_CAMPAIGN_BODY = `Hello {{name}},

I am Muhammad Bilal Rasheed, a web designer and developer. I noticed that {{company}} does not appear to have its own website yet. Many customers check Google first, and without a website, inquiries can go straight to a competitor.

I can build a clean, mobile-friendly website for {{business}}, with your services, prices, and a WhatsApp button in one place.

Would you like me to send a short plan and price? There is no obligation.

Kind regards,
Muhammad Bilal Rasheed
muhammadbilalrasheed.online`;

export interface CreateCampaignInput {
  name: string; subject?: string; bodyTemplate?: string;
  recipientsText?: string; recipients?: CampaignRecipientInput[];
  dailyLimit?: number; batchSize?: number; delaySeconds?: number; kind?: string; parentCampaignId?: number | null;
}

export function createCampaign(store: Store, input: CreateCampaignInput) {
  const name = clean(input.name);
  if (!name) throw new Error("campaign name required");
  const raw = input.recipients ?? parseRecipientList(input.recipientsText ?? "");
  if (!raw.length) throw new Error("recipient list required");
  const checked = validateRecipients(raw, store.optedOutEmails());
  if (!checked.valid.length) throw new Error("no valid recipients in list");
  const subject = clean(input.subject) || DEFAULT_CAMPAIGN_SUBJECT;
  const bodyTemplate = clean(input.bodyTemplate) || DEFAULT_CAMPAIGN_BODY;
  const campaign = store.createCampaign({
    name, subject, bodyTemplate,
    dailyLimit: clampInt(input.dailyLimit, 30, 1, 200),
    batchSize: clampInt(input.batchSize, 10, 1, 50),
    delaySeconds: clampInt(input.delaySeconds, 60, 0, 3600), kind: input.kind ?? "initial", parentCampaignId: input.parentCampaignId ?? null,
  });
  for (const r of checked.valid) {
    const d = personalisedDraft(subject, bodyTemplate, r);
    store.addCampaignRecipient(campaign.id, r, d.subject, d.body);
  }
  return { campaign, import: { valid: checked.valid.length, duplicates: checked.duplicates, invalid: checked.invalid, optedOut: checked.optedOut },
    recipients: store.listCampaignRecipients(campaign.id) };
}

function clampInt(v: unknown, dflt: number, min: number, max: number): number {
  const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

export function campaignPreview(store: Store, input: CreateCampaignInput) {
  const raw = input.recipients ?? parseRecipientList(input.recipientsText ?? "");
  const checked = validateRecipients(raw, store.optedOutEmails());
  const subject = clean(input.subject) || DEFAULT_CAMPAIGN_SUBJECT;
  const bodyTemplate = clean(input.bodyTemplate) || DEFAULT_CAMPAIGN_BODY;
  return { valid: checked.valid, validCount: checked.valid.length, duplicates: checked.duplicates,
    invalid: checked.invalid, optedOut: checked.optedOut,
    dailyLimit: clampInt(input.dailyLimit, 30, 1, 200), batchSize: clampInt(input.batchSize, 10, 1, 50),
    sample: checked.valid.slice(0, 3).map((r) => ({ email: r.email, ...personalisedDraft(subject, bodyTemplate, r) })) };
}

/** Create with a Gemini-personalised draft per contact; template fallback
 *  per contact if Gemini is unavailable. Still draft-only until approval. */
export async function createCampaignWithAi(store: Store, input: CreateCampaignInput,
  draftFn: typeof campaignDraftWithGemini = campaignDraftWithGemini) {
  const created = createCampaign(store, input);
  if (aiMode() === "mock" && draftFn === campaignDraftWithGemini) return created;
  const subject = clean(input.subject) || DEFAULT_CAMPAIGN_SUBJECT;
  const customTemplate = !!clean(input.bodyTemplate);
  const recipients: CampaignRecipient[] = [];
  for (const r of created.recipients) {
    if (customTemplate) { recipients.push(r); continue; }
    try {
      const d = await draftFn(r);
      const withOptOut = /STOP|unsubscribe|opt.?out/i.test(d.body) ? d.body : `${d.body}\n\n—\n${OPT_OUT_LINE}`;
      recipients.push(store.updateCampaignRecipient(r.id, { draftSubject: d.subject, draftBody: withOptOut, draftSource: "gemini" }));
    } catch { recipients.push(r); }
  }
  return { ...created, recipients };
}

/** Follow-up campaign for sent non-repliers only. Draft-only; Ho must
 *  approve this new campaign before anything sends. */
export function createFollowupCampaign(store: Store, campaignId: number) {
  const parent = store.getCampaign(campaignId);
  if (!parent) throw new Error("campaign not found");
  const opted = store.optedOutEmails();
  const targets = store.listCampaignRecipients(campaignId)
    .filter((r) => r.status === "sent" && !opted.has(r.email));
  if (!targets.length) throw new Error("no sent non-repliers to follow up");
  return createCampaign(store, {
    name: `${parent.name} — follow-up`, kind: "followup", parentCampaignId: parent.id,
    dailyLimit: parent.dailyLimit, batchSize: parent.batchSize, delaySeconds: parent.delaySeconds,
    subject: "Following up — a website idea for {{company}}",
    bodyTemplate: `Hello {{name}},\n\nI wanted to follow up on my previous email about a website for {{company}}. A clear website can put your services, prices, and WhatsApp contact in one place for customers in {{city}}.\n\nWould you like me to send a short plan? There is no obligation.\n\nKind regards,\nMuhammad Bilal Rasheed\nmuhammadbilalrasheed.online`,
    recipients: targets.map((r) => ({ email: r.email, name: r.name, company: r.company, business: r.business, city: r.city, website: r.website, source: r.source, problem: r.problem })),
  });
}

export function markCampaignBounce(store: Store, recipientId: number, error = "Email bounced"): CampaignRecipient {
  const r = store.getCampaignRecipient(recipientId);
  if (!r) throw new Error("recipient not found");
  return store.updateCampaignRecipient(recipientId, { status: "bounced", error, bouncedAt: new Date().toISOString() });
}

/** Ho approval gate: campaign must be approved before any send. */
export function approveCampaign(store: Store, id: number): Campaign {
  const c = store.getCampaign(id); if (!c) throw new Error("campaign not found");
  if (c.status === "sent") throw new Error("campaign already sent");
  return store.updateCampaign(id, { status: "approved", approvedAt: new Date().toISOString() })!;
}
export function pauseCampaign(store: Store, id: number): Campaign {
  const c = store.getCampaign(id); if (!c) throw new Error("campaign not found");
  return store.updateCampaign(id, { status: "paused" })!;
}

export interface SendBatchResult { sent: number; failed: number; skipped: number; remaining: number; campaign: Campaign; waitingSeconds?: number; nextBatchAt?: string | null; }

/**
 * Send one paced batch. Only for an APPROVED campaign. Respects batchSize
 * and the rolling 24h dailyLimit across campaigns; delaySeconds is the
 * minimum gap the scheduler/Ho should leave between batches (recorded on
 * the campaign; a single call never sleeps, so tests stay fast and no
 * burst ever leaves in one call beyond batchSize).
 */
export async function sendCampaignBatch(store: Store, mail: MailConnector, id: number): Promise<SendBatchResult> {
  const c = store.getCampaign(id); if (!c) throw new Error("campaign not found");
  if (c.status !== "approved" && c.status !== "sending")
    throw new Error("campaign not approved — Ho approval required before sending");
  const lastSent = store.listCampaignRecipients(id).map((r) => r.sentAt).filter(Boolean).sort().at(-1);
  if (lastSent && c.delaySeconds > 0) {
    const nextAt = new Date(lastSent).getTime() + c.delaySeconds * 1000;
    if (Date.now() < nextAt) return { sent: 0, failed: 0, skipped: 0,
      remaining: store.listCampaignRecipients(id).filter((r) => r.status === "pending").length,
      campaign: c, waitingSeconds: Math.ceil((nextAt - Date.now()) / 1000), nextBatchAt: new Date(nextAt).toISOString() };
  }
  const sentToday = store.campaignSentSince(new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  const allowance = Math.max(0, Math.min(c.batchSize, c.dailyLimit - sentToday));
  const pending = store.listCampaignRecipients(id).filter((r) => r.status === "pending");
  let sent = 0, failed = 0, skipped = 0;
  const optedOut = store.optedOutEmails();
  for (const r of pending.slice(0, allowance)) {
    if (optedOut.has(r.email)) { store.updateCampaignRecipient(r.id, { status: "opted_out" }); skipped++; continue; }
    try {
      await mail.sendEmail(r.email, r.draftSubject, r.draftBody, `campaign-${id}-${r.id}`);
      store.updateCampaignRecipient(r.id, { status: "sent", sentAt: new Date().toISOString(), error: null });
      store.recordEvent(r.email, null, "campaign_sent", `Campaign "${c.name}" email sent`);
      sent++;
    } catch (e: any) {
      store.updateCampaignRecipient(r.id, { status: "failed", error: String(e?.message ?? e).slice(0, 300) });
      failed++;
    }
  }
  const remaining = store.listCampaignRecipients(id).filter((r) => r.status === "pending").length;
  const campaign = store.updateCampaign(id, { status: remaining ? "sending" : "sent" })!;
  return { sent, failed, skipped, remaining, campaign, waitingSeconds: 0, nextBatchAt: remaining && c.delaySeconds ? new Date(Date.now() + c.delaySeconds * 1000).toISOString() : null };
}

/** Reply received -> recipient becomes a normal lead in the inbox pipeline. */
export function markCampaignReply(store: Store, recipientId: number, replyText = ""): CampaignRecipient {
  const r = store.getCampaignRecipient(recipientId); if (!r) throw new Error("recipient not found");
  const lead = store.upsertLead({
    name: r.name || r.company || r.email, email: r.email,
    project: r.business ? `${r.business} website` : "Website enquiry (campaign reply)",
    serviceKey: null, budget: null, timeline: null, city: r.city || null,
    language: "english", score: "warm", status: "qualifying",
    threadId: `campaign-reply-${r.campaignId}-${r.id}`,
    summary: `Replied to campaign email${replyText ? `: ${replyText.slice(0, 240)}` : ""}`,
    source: "campaign",
  } as any);
  store.recordEvent(r.email, lead.id, "campaign_replied", `Replied to campaign #${r.campaignId}`);
  return store.updateCampaignRecipient(r.id, { status: "replied", repliedAt: new Date().toISOString(), leadId: lead.id })!;
}

export function optOutEmail(store: Store, email: string): void {
  const e = clean(email).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error("valid email required");
  store.addOptOut(e);
}
