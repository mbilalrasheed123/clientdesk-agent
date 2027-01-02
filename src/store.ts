import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Alert, Campaign, CampaignRecipient, CampaignRecipientInput, Followup, KbEntry, Lead, LeadEvent, Quote, ReminderDraft, ReplyTemplate } from "./types.ts";

const now = () => new Date().toISOString();

export class Store {
  db: DatabaseSync;
  constructor(path = process.env.CLIENTDESK_DB ?? "data/clientdesk.db") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, project TEXT,
        service_key TEXT, budget TEXT, timeline TEXT, city TEXT, language TEXT,
        score TEXT, status TEXT, thread_id TEXT UNIQUE, summary TEXT,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, amount REAL,
        currency TEXT, service_key TEXT, draft_text TEXT, status TEXT,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS followups (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, calendar_event_id TEXT,
        due_at TEXT, title TEXT, done INTEGER DEFAULT 0, created_at TEXT);
      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, kind TEXT,
        message TEXT, read INTEGER DEFAULT 0, created_at TEXT);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS kb_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, content TEXT, tags TEXT,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS reply_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, language TEXT, category TEXT, body TEXT,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS lead_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, email TEXT, kind TEXT, summary TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS reminder_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, followup_id INTEGER, body TEXT,
        status TEXT, created_at TEXT, updated_at TEXT);
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, subject TEXT, body_template TEXT,
        status TEXT DEFAULT 'draft', daily_limit INTEGER DEFAULT 30, batch_size INTEGER DEFAULT 10,
        delay_seconds INTEGER DEFAULT 60, approved_at TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS campaign_recipients (
        id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, email TEXT, name TEXT,
        company TEXT, business TEXT, city TEXT, status TEXT DEFAULT 'pending',
        draft_subject TEXT, draft_body TEXT, error TEXT, sent_at TEXT, replied_at TEXT,
        lead_id INTEGER, created_at TEXT, updated_at TEXT, UNIQUE(campaign_id, email));
      CREATE TABLE IF NOT EXISTS email_optouts (email TEXT PRIMARY KEY, created_at TEXT);
    `);
    const campCols = (this.db.prepare("PRAGMA table_info(campaigns)").all() as any[]).map((c) => c.name);
    if (!campCols.includes("kind")) this.db.exec("ALTER TABLE campaigns ADD COLUMN kind TEXT DEFAULT 'initial'");
    if (!campCols.includes("parent_campaign_id")) this.db.exec("ALTER TABLE campaigns ADD COLUMN parent_campaign_id INTEGER");
    const recipCols = (this.db.prepare("PRAGMA table_info(campaign_recipients)").all() as any[]).map((c) => c.name);
    for (const col of ["website", "source", "problem", "draft_source", "bounced_at"])
      if (!recipCols.includes(col)) this.db.exec(`ALTER TABLE campaign_recipients ADD COLUMN ${col} TEXT`);
    // Demo/real separation (2027-01-01): existing DBs get source+archived;
    // example.com / demo-thread rows are classified demo and hidden from
    // production stats/lists by default. Nothing is deleted.
    const cols = (this.db.prepare("PRAGMA table_info(leads)").all() as any[]).map((c) => c.name);
    if (!cols.includes("source")) this.db.exec("ALTER TABLE leads ADD COLUMN source TEXT");
    if (!cols.includes("archived")) this.db.exec("ALTER TABLE leads ADD COLUMN archived INTEGER DEFAULT 0");
    this.db.exec(`UPDATE leads SET source='demo' WHERE source IS NULL AND
      (lower(email) LIKE '%@example.com' OR lower(email) LIKE '%.example' OR thread_id LIKE 'demo-%' OR thread_id LIKE 'test-%')`);
    this.db.exec("UPDATE leads SET source='gmail' WHERE source IS NULL");
    this.seedDefaults();
  }

  upsertLead(l: Omit<Lead, "id" | "createdAt" | "updatedAt">): Lead {
    const existing = this.db.prepare("SELECT id FROM leads WHERE thread_id=?").get(l.threadId) as any;
    if (existing) {
      this.db.prepare(`UPDATE leads SET name=?,email=?,project=?,service_key=?,budget=?,timeline=?,city=?,language=?,score=?,summary=?,source=COALESCE(?,source),updated_at=? WHERE id=?`)
        .run(l.name, l.email, l.project, l.serviceKey, l.budget, l.timeline, l.city, l.language, l.score, l.summary, (l as any).source ?? classifyLeadSource(l.email, l.threadId), now(), existing.id);
      return this.getLead(existing.id)!;
    }
    const r = this.db.prepare(`INSERT INTO leads (name,email,project,service_key,budget,timeline,city,language,score,status,thread_id,summary,source,archived,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`)
      .run(l.name, l.email, l.project, l.serviceKey, l.budget, l.timeline, l.city, l.language, l.score, l.status, l.threadId, l.summary, (l as any).source ?? classifyLeadSource(l.email, l.threadId), now(), now());
    return this.getLead(Number(r.lastInsertRowid))!;
  }

  getLead(id: number): Lead | null {
    const r = this.db.prepare("SELECT * FROM leads WHERE id=?").get(id) as any;
    return r ? rowToLead(r) : null;
  }
  listLeads(): Lead[] {
    return (this.db.prepare("SELECT * FROM leads ORDER BY id DESC").all() as any[]).map(rowToLead);
  }
  /** Production view: real leads only (demo + archived hidden, not deleted). */
  visibleLeads(): Lead[] { return this.listLeads().filter((l) => l.source !== "demo" && !l.archived); }
  demoLeads(): Lead[] { return this.listLeads().filter((l) => l.source === "demo"); }
  archiveLead(id: number, archived = true) {
    this.db.prepare("UPDATE leads SET archived=?,updated_at=? WHERE id=?").run(archived ? 1 : 0, now(), id);
  }
  /** Safe cleanup plan executor: archive demo leads (reversible), never delete. */
  archiveDemoLeads(): number {
    const r = this.db.prepare("UPDATE leads SET archived=1,updated_at=? WHERE source='demo' AND COALESCE(archived,0)=0").run(now()) as any;
    return Number(r.changes);
  }
  setLeadStatus(id: number, status: string) {
    this.db.prepare("UPDATE leads SET status=?,updated_at=? WHERE id=?").run(status, now(), id);
  }

  createQuote(q: Omit<Quote, "id" | "createdAt" | "updatedAt">): Quote {
    const r = this.db.prepare("INSERT INTO quotes (lead_id,amount,currency,service_key,draft_text,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(q.leadId, q.amount, q.currency, q.serviceKey, q.draftText, q.status, now(), now());
    return this.getQuote(Number(r.lastInsertRowid))!;
  }
  getQuote(id: number): Quote | null {
    const r = this.db.prepare("SELECT * FROM quotes WHERE id=?").get(id) as any;
    return r ? rowToQuote(r) : null;
  }
  quotesForLead(leadId: number): Quote[] {
    return (this.db.prepare("SELECT * FROM quotes WHERE lead_id=? ORDER BY id DESC").all(leadId) as any[]).map(rowToQuote);
  }
  updateQuote(id: number, patch: Partial<Quote>) {
    const q = this.getQuote(id); if (!q) return null;
    const next = { ...q, ...patch };
    this.db.prepare("UPDATE quotes SET amount=?,currency=?,service_key=?,draft_text=?,status=?,updated_at=? WHERE id=?")
      .run(next.amount, next.currency, next.serviceKey, next.draftText, next.status, now(), id);
    return this.getQuote(id);
  }

  createFollowup(f: Omit<Followup, "id" | "createdAt">): Followup {
    const r = this.db.prepare("INSERT INTO followups (lead_id,calendar_event_id,due_at,title,done,created_at) VALUES (?,?,?,?,?,?)")
      .run(f.leadId, f.calendarEventId, f.dueAt, f.title, f.done ? 1 : 0, now());
    return this.listFollowups().find((x) => x.id === Number(r.lastInsertRowid))!;
  }
  listFollowups(): Followup[] {
    return (this.db.prepare("SELECT * FROM followups ORDER BY due_at").all() as any[]).map((r) => ({
      id: r.id, leadId: r.lead_id, calendarEventId: r.calendar_event_id, dueAt: r.due_at,
      title: r.title, done: !!r.done, createdAt: r.created_at,
    }));
  }
  completeFollowup(id: number) { this.db.prepare("UPDATE followups SET done=1 WHERE id=?").run(id); }

  createAlert(leadId: number, kind: string, message: string): Alert {
    const r = this.db.prepare("INSERT INTO alerts (lead_id,kind,message,read,created_at) VALUES (?,?,?,0,?)").run(leadId, kind, message, now());
    return this.listAlerts().find((a) => a.id === Number(r.lastInsertRowid))!;
  }
  listAlerts(): Alert[] {
    return (this.db.prepare("SELECT * FROM alerts ORDER BY id DESC").all() as any[]).map((r) => ({
      id: r.id, leadId: r.lead_id, kind: r.kind, message: r.message, read: !!r.read, createdAt: r.created_at,
    }));
  }
  markAlertRead(id: number) { this.db.prepare("UPDATE alerts SET read=1 WHERE id=?").run(id); }

  private seedDefaults() {
    if (!this.getSetting("kbSeeded")) {
      const kb: [string, string, string][] = [
        ["Services and prices", "Landing page Rs 15,000. Business website Rs 40,000. Custom website Rs 95,000. Ecommerce store Rs 110,000. Real estate website international $1,950. Custom web app / SaaS Rs 210,000.", "price prices cost landing business custom ecommerce store saas real estate"],
        ["Process and terms", "Terms are 50% advance and 50% on launch. Work starts after requirement discussion and advance. Client reviews design before launch.", "process terms advance payment launch start"],
        ["Ecommerce store features", "Online store includes product pages, cart, checkout, mobile friendly design and WhatsApp order button.", "ecommerce store shopify woocommerce products checkout orders"],
        ["Real estate website features", "Real estate website includes property listings, search, agent profile and WhatsApp lead button.", "real estate property listings agent leads"],
        ["Support after launch", "After launch, basic guidance is provided so the client can update content. Bigger changes are quoted separately.", "support launch update maintenance help"],
      ];
      for (const [title, content, tags] of kb) this.createKb({ title, content, tags });
      this.setSetting("kbSeeded", "true");
    }
    if (!this.getSetting("templatesSeeded")) {
      const tpl: [string, string, string, string][] = [
        ["Clarify English (legacy language)", "roman-urdu", "clarify", "Hello {{name}},\n\nThank you for your message. {{question}}\n\nKind regards,\n{{owner}}"],
        ["Clarify English", "english", "clarify", "Hello {{name}},\n\nThanks for your message. {{question}}\n\n{{owner}}"],
        ["Quote English (legacy language)", "roman-urdu", "quote", "Hello {{name}},\n\nThank you for getting in touch. Based on your requirements, the quote for a {{service}} is {{amount}}.\nTerms: {{terms}}.\n\nIf this works for you, please let me know and I will share the next steps.\n\nKind regards,\n{{owner}}\nmuhammadbilalrasheed.online"],
        ["Quote English", "english", "quote", "Hello {{name}},\n\nThanks for getting in touch. Based on your requirement, the quote for a {{service}} is {{amount}}.\nTerms: {{terms}}.\n\nIf that works for you, let me know and I will share the next step. Happy to answer any questions.\n\n{{owner}}\nmuhammadbilalrasheed.online"],
        ["Follow-up English (legacy language)", "roman-urdu", "followup", "Hello {{name}},\n\nI wanted to follow up on the quote for your {{project}}. Please let me know if you have any questions.\n\nKind regards,\n{{owner}}"],
        ["Follow-up English", "english", "followup", "Hello {{name}},\n\nI wanted to follow up on the quote for your {{project}}. Please let me know if you have any questions.\n\n{{owner}}"],
      ];
      for (const [name, language, category, body] of tpl) this.createTemplate({ name, language: language as any, category, body });
      this.setSetting("templatesSeeded", "true");
    }
  }

  // Knowledge base CRUD
  createKb(e: { title: string; content: string; tags?: string }): KbEntry {
    const r = this.db.prepare("INSERT INTO kb_entries (title,content,tags,created_at,updated_at) VALUES (?,?,?,?,?)")
      .run(e.title, e.content, e.tags ?? "", now(), now());
    return this.getKb(Number(r.lastInsertRowid))!;
  }
  getKb(id: number): KbEntry | null {
    const r = this.db.prepare("SELECT * FROM kb_entries WHERE id=?").get(id) as any;
    return r ? { id: r.id, title: r.title, content: r.content, tags: r.tags, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  }
  listKb(): KbEntry[] {
    return (this.db.prepare("SELECT * FROM kb_entries ORDER BY id").all() as any[]).map((r) => this.getKb(r.id)!);
  }
  updateKb(id: number, patch: Partial<KbEntry>): KbEntry | null {
    const cur = this.getKb(id); if (!cur) return null;
    const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    this.db.prepare("UPDATE kb_entries SET title=?,content=?,tags=?,updated_at=? WHERE id=?").run(n.title, n.content, n.tags, now(), id);
    return this.getKb(id);
  }
  deleteKb(id: number): boolean {
    return Number((this.db.prepare("DELETE FROM kb_entries WHERE id=?").run(id) as any).changes) > 0;
  }

  // Reply templates CRUD
  createTemplate(t: { name: string; language: ReplyTemplate["language"]; category: string; body: string }): ReplyTemplate {
    const r = this.db.prepare("INSERT INTO reply_templates (name,language,category,body,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run(t.name, t.language, t.category, t.body, now(), now());
    return this.getTemplate(Number(r.lastInsertRowid))!;
  }
  getTemplate(id: number): ReplyTemplate | null {
    const r = this.db.prepare("SELECT * FROM reply_templates WHERE id=?").get(id) as any;
    return r ? { id: r.id, name: r.name, language: r.language, category: r.category, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  }
  listTemplates(): ReplyTemplate[] {
    return (this.db.prepare("SELECT * FROM reply_templates ORDER BY id").all() as any[]).map((r) => this.getTemplate(r.id)!);
  }
  updateTemplate(id: number, patch: Partial<ReplyTemplate>): ReplyTemplate | null {
    const cur = this.getTemplate(id); if (!cur) return null;
    const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    this.db.prepare("UPDATE reply_templates SET name=?,language=?,category=?,body=?,updated_at=? WHERE id=?")
      .run(n.name, n.language, n.category, n.body, now(), id);
    return this.getTemplate(id);
  }
  deleteTemplate(id: number): boolean {
    return Number((this.db.prepare("DELETE FROM reply_templates WHERE id=?").run(id) as any).changes) > 0;
  }

  // Lead history / memory
  recordEvent(email: string, leadId: number | null, kind: string, summary: string): LeadEvent {
    const r = this.db.prepare("INSERT INTO lead_events (lead_id,email,kind,summary,created_at) VALUES (?,?,?,?,?)")
      .run(leadId, email.toLowerCase(), kind, summary, now());
    return this.listEvents(email).find((e) => e.id === Number(r.lastInsertRowid))!;
  }
  listEvents(email?: string): LeadEvent[] {
    const rows = (email
      ? this.db.prepare("SELECT * FROM lead_events WHERE lower(email)=? ORDER BY id").all(email.toLowerCase())
      : this.db.prepare("SELECT * FROM lead_events ORDER BY id").all()) as any[];
    return rows.map((r) => ({ id: r.id, leadId: r.lead_id, email: r.email, kind: r.kind, summary: r.summary, createdAt: r.created_at }));
  }
  leadsByEmail(email: string): Lead[] {
    return this.listLeads().filter((l) => l.email.toLowerCase() === email.toLowerCase());
  }
  leadHistory(email: string) {
    const leads = this.leadsByEmail(email);
    const ids = new Set(leads.map((l) => l.id));
    return {
      email: email.toLowerCase(),
      returningClient: leads.length > 1,
      leads,
      quotes: this.listQuotes().filter((q) => ids.has(q.leadId)),
      followups: this.listFollowups().filter((f) => ids.has(f.leadId)),
      alerts: this.listAlerts().filter((a) => ids.has(a.leadId)),
      events: this.listEvents(email),
    };
  }
  listQuotes(): Quote[] {
    return (this.db.prepare("SELECT * FROM quotes ORDER BY id DESC").all() as any[]).map(rowToQuote);
  }

  // Reminder drafts (no-reply follow-up, approval-gated like quotes)
  createReminder(leadId: number, followupId: number, body: string): ReminderDraft {
    const r = this.db.prepare("INSERT INTO reminder_drafts (lead_id,followup_id,body,status,created_at,updated_at) VALUES (?,?,?,'draft',?,?)")
      .run(leadId, followupId, body, now(), now());
    return this.getReminder(Number(r.lastInsertRowid))!;
  }
  getReminder(id: number): ReminderDraft | null {
    const r = this.db.prepare("SELECT * FROM reminder_drafts WHERE id=?").get(id) as any;
    return r ? { id: r.id, leadId: r.lead_id, followupId: r.followup_id, body: r.body, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  }
  listReminders(): ReminderDraft[] {
    return (this.db.prepare("SELECT * FROM reminder_drafts ORDER BY id DESC").all() as any[]).map((r) => this.getReminder(r.id)!);
  }
  reminderForFollowup(followupId: number): ReminderDraft | null {
    return this.listReminders().find((r) => r.followupId === followupId) ?? null;
  }
  updateReminder(id: number, patch: Partial<ReminderDraft>): ReminderDraft | null {
    const cur = this.getReminder(id); if (!cur) return null;
    const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    this.db.prepare("UPDATE reminder_drafts SET body=?,status=?,updated_at=? WHERE id=?").run(n.body, n.status, now(), id);
    return this.getReminder(id);
  }

  getSetting(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as any;
    return r?.value ?? null;
  }
  setSetting(key: string, value: string) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  stats(opts: { includeDemo?: boolean } = {}) {
    const all = this.listLeads();
    const leads = opts.includeDemo ? all : all.filter((l) => l.source !== "demo" && !l.archived);
    const leadIds = new Set(leads.map((l) => l.id));
    const quotes = this.listQuotes().filter((q) => leadIds.has(q.leadId));
    const quotesByStatus: Record<string, number> = {};
    const pipelineValue: Record<string, number> = {};
    for (const q of quotes) {
      quotesByStatus[q.status] = (quotesByStatus[q.status] ?? 0) + 1;
      if (q.status === "draft" || q.status === "approved")
        pipelineValue[q.currency] = (pipelineValue[q.currency] ?? 0) + q.amount;
    }
    const campaigns = this.listCampaigns();
    return {
      leads: leads.length,
      demoLeads: all.filter((l) => l.source === "demo").length,
      archivedLeads: all.filter((l) => l.archived).length,
      hot: leads.filter((l) => l.score === "hot").length,
      warm: leads.filter((l) => l.score === "warm").length,
      cold: leads.filter((l) => l.score === "cold" && l.status !== "spam").length,
      quotesByStatus,
      pipelineValue,
      pendingFollowups: this.listFollowups().filter((f) => !f.done && leadIds.has(f.leadId)).length,
      unreadAlerts: this.listAlerts().filter((a) => !a.read && leadIds.has(a.leadId)).length,
      spam: leads.filter((l) => l.status === "spam").length,
      kbEntries: this.listKb().length,
      templates: this.listTemplates().length,
      pendingReminders: this.listReminders().filter((r) => r.status === "draft" && leadIds.has(r.leadId)).length,
      campaigns: campaigns.length,
      campaignRecipients: this.db.prepare("SELECT status, COUNT(*) c FROM campaign_recipients GROUP BY status").all(),
    };
  }

  // ---- Email-list campaigns ----
  createCampaign(c: { name: string; subject: string; bodyTemplate: string; dailyLimit: number; batchSize: number; delaySeconds: number; kind?: string; parentCampaignId?: number | null }): Campaign {
    const r = this.db.prepare(`INSERT INTO campaigns (name,subject,body_template,status,daily_limit,batch_size,delay_seconds,kind,parent_campaign_id,created_at,updated_at)
      VALUES (?,?,?,'draft',?,?,?,?,?,?,?)`).run(c.name, c.subject, c.bodyTemplate, c.dailyLimit, c.batchSize, c.delaySeconds, c.kind ?? "initial", c.parentCampaignId ?? null, now(), now());
    return this.getCampaign(Number(r.lastInsertRowid))!;
  }
  getCampaign(id: number): Campaign | null {
    const r = this.db.prepare("SELECT * FROM campaigns WHERE id=?").get(id) as any;
    return r ? rowToCampaign(r) : null;
  }
  listCampaigns(): Campaign[] {
    return (this.db.prepare("SELECT * FROM campaigns ORDER BY id DESC").all() as any[]).map(rowToCampaign);
  }
  updateCampaign(id: number, patch: Partial<Campaign>): Campaign | null {
    const cur = this.getCampaign(id); if (!cur) return null;
    const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    this.db.prepare("UPDATE campaigns SET name=?,subject=?,body_template=?,status=?,daily_limit=?,batch_size=?,delay_seconds=?,approved_at=?,updated_at=? WHERE id=?")
      .run(n.name, n.subject, n.bodyTemplate, n.status, n.dailyLimit, n.batchSize, n.delaySeconds, n.approvedAt, now(), id);
    return this.getCampaign(id);
  }
  addCampaignRecipient(campaignId: number, r: CampaignRecipientInput, draftSubject: string, draftBody: string, draftSource = "template"): CampaignRecipient {
    const res = this.db.prepare(`INSERT INTO campaign_recipients
      (campaign_id,email,name,company,business,city,website,source,problem,draft_source,status,draft_subject,draft_body,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?)`)
      .run(campaignId, r.email.toLowerCase(), r.name ?? "", r.company ?? "", r.business ?? "", r.city ?? "", r.website ?? "", r.source ?? "", r.problem ?? "", draftSource, draftSubject, draftBody, now(), now());
    return this.getCampaignRecipient(Number(res.lastInsertRowid))!;
  }
  getCampaignRecipient(id: number): CampaignRecipient | null {
    const r = this.db.prepare("SELECT * FROM campaign_recipients WHERE id=?").get(id) as any;
    return r ? rowToRecipient(r) : null;
  }
  listCampaignRecipients(campaignId: number): CampaignRecipient[] {
    return (this.db.prepare("SELECT * FROM campaign_recipients WHERE campaign_id=? ORDER BY id").all(campaignId) as any[]).map(rowToRecipient);
  }
  updateCampaignRecipient(id: number, patch: Partial<CampaignRecipient>): CampaignRecipient {
    const cur = this.getCampaignRecipient(id)!;
    const n = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    this.db.prepare("UPDATE campaign_recipients SET status=?,error=?,sent_at=?,replied_at=?,bounced_at=?,lead_id=?,draft_subject=?,draft_body=?,draft_source=?,updated_at=? WHERE id=?")
      .run(n.status, n.error, n.sentAt, n.repliedAt, n.bouncedAt ?? null, n.leadId, n.draftSubject, n.draftBody, n.draftSource ?? "template", now(), id);
    return this.getCampaignRecipient(id)!;
  }
  campaignSentSince(iso: string): number {
    const r = this.db.prepare("SELECT COUNT(*) c FROM campaign_recipients WHERE sent_at>=?").get(iso) as any;
    return Number(r.c);
  }
  addOptOut(email: string) {
    this.db.prepare("INSERT INTO email_optouts(email,created_at) VALUES(?,?) ON CONFLICT(email) DO NOTHING").run(email.toLowerCase(), now());
    this.db.prepare("UPDATE campaign_recipients SET status='opted_out',updated_at=? WHERE lower(email)=? AND status='pending'").run(now(), email.toLowerCase());
  }
  optedOutEmails(): Set<string> {
    return new Set((this.db.prepare("SELECT email FROM email_optouts").all() as any[]).map((r) => String(r.email).toLowerCase()));
  }

}

export function classifyLeadSource(email: string, threadId: string): string {
  const e = String(email ?? "").toLowerCase(); const t = String(threadId ?? "");
  if (e.endsWith("@example.com") || e.endsWith(".example") || t.startsWith("demo-") || t.startsWith("test-")) return "demo";
  if (t.startsWith("campaign-")) return "campaign";
  return "gmail";
}
function rowToLead(r: any): Lead {
  return { id: r.id, name: r.name, email: r.email, project: r.project, serviceKey: r.service_key,
    budget: r.budget, timeline: r.timeline, city: r.city, language: r.language, score: r.score,
    status: r.status, threadId: r.thread_id, summary: r.summary,
    source: r.source ?? classifyLeadSource(r.email, r.thread_id), archived: !!r.archived,
    createdAt: r.created_at, updatedAt: r.updated_at };
}
function rowToCampaign(r: any): Campaign {
  return { id: r.id, name: r.name, subject: r.subject, bodyTemplate: r.body_template, status: r.status,
    dailyLimit: r.daily_limit, batchSize: r.batch_size, delaySeconds: r.delay_seconds, kind: r.kind ?? "initial", parentCampaignId: r.parent_campaign_id ?? null,
    approvedAt: r.approved_at, createdAt: r.created_at, updatedAt: r.updated_at };
}
function rowToRecipient(r: any): CampaignRecipient {
  return { id: r.id, campaignId: r.campaign_id, email: r.email, name: r.name, company: r.company,
    business: r.business, city: r.city, website: r.website ?? "", source: r.source ?? "", problem: r.problem ?? "", draftSource: r.draft_source ?? "template", status: r.status, draftSubject: r.draft_subject,
    draftBody: r.draft_body, error: r.error, sentAt: r.sent_at, repliedAt: r.replied_at, bouncedAt: r.bounced_at ?? null,
    leadId: r.lead_id, createdAt: r.created_at, updatedAt: r.updated_at };
}
function rowToQuote(r: any): Quote {
  return { id: r.id, leadId: r.lead_id, amount: r.amount, currency: r.currency, serviceKey: r.service_key,
    draftText: r.draft_text, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}
