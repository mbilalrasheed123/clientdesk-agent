import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Alert, Followup, Lead, Quote } from "./types.ts";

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
    `);
  }

  upsertLead(l: Omit<Lead, "id" | "createdAt" | "updatedAt">): Lead {
    const existing = this.db.prepare("SELECT id FROM leads WHERE thread_id=?").get(l.threadId) as any;
    if (existing) {
      this.db.prepare(`UPDATE leads SET name=?,email=?,project=?,service_key=?,budget=?,timeline=?,city=?,language=?,score=?,summary=?,updated_at=? WHERE id=?`)
        .run(l.name, l.email, l.project, l.serviceKey, l.budget, l.timeline, l.city, l.language, l.score, l.summary, now(), existing.id);
      return this.getLead(existing.id)!;
    }
    const r = this.db.prepare(`INSERT INTO leads (name,email,project,service_key,budget,timeline,city,language,score,status,thread_id,summary,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(l.name, l.email, l.project, l.serviceKey, l.budget, l.timeline, l.city, l.language, l.score, l.status, l.threadId, l.summary, now(), now());
    return this.getLead(Number(r.lastInsertRowid))!;
  }

  getLead(id: number): Lead | null {
    const r = this.db.prepare("SELECT * FROM leads WHERE id=?").get(id) as any;
    return r ? rowToLead(r) : null;
  }
  listLeads(): Lead[] {
    return (this.db.prepare("SELECT * FROM leads ORDER BY id DESC").all() as any[]).map(rowToLead);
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

  getSetting(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as any;
    return r?.value ?? null;
  }
  setSetting(key: string, value: string) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  stats() {
    const leads = this.listLeads();
    const quotes = this.db.prepare("SELECT status, COUNT(*) c FROM quotes GROUP BY status").all() as any[];
    return {
      leads: leads.length,
      hot: leads.filter((l) => l.score === "hot").length,
      warm: leads.filter((l) => l.score === "warm").length,
      cold: leads.filter((l) => l.score === "cold").length,
      quotesByStatus: Object.fromEntries(quotes.map((q) => [q.status, q.c])),
      pendingFollowups: this.listFollowups().filter((f) => !f.done).length,
      unreadAlerts: this.listAlerts().filter((a) => !a.read).length,
    };
  }
}

function rowToLead(r: any): Lead {
  return { id: r.id, name: r.name, email: r.email, project: r.project, serviceKey: r.service_key,
    budget: r.budget, timeline: r.timeline, city: r.city, language: r.language, score: r.score,
    status: r.status, threadId: r.thread_id, summary: r.summary, createdAt: r.created_at, updatedAt: r.updated_at };
}
function rowToQuote(r: any): Quote {
  return { id: r.id, leadId: r.lead_id, amount: r.amount, currency: r.currency, serviceKey: r.service_key,
    draftText: r.draft_text, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}
