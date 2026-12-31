import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { loadPrices } from "./prices.ts";
import { approveQuote, approveReminder, editQuote, processInquiry, rejectQuote, rejectReminder, watchOnce } from "./pipeline.ts";
import { notifyHotLead } from "./alerts.ts";
import { searchKb } from "./kb.ts";
import { leadVars, renderTemplate } from "./templates.ts";
import { weeklyReport } from "./report.ts";
import type { CalendarConnector, MailConnector } from "./connectors.ts";
import type { Store } from "./store.ts";
import type { Inquiry } from "./types.ts";
import { getSettings, updateSettings } from "./settings.ts";
import { dueFollowups, runSchedulerOnce } from "./scheduler.ts";

export interface ApiDeps { store: Store; mail: MailConnector; calendar: CalendarConnector }

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
}
async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > 1_000_000) throw new Error("body too large"); chunks.push(c as Buffer); }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error("invalid JSON body"); }
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createApi(deps: ApiDeps) {
  const { store, mail, calendar } = deps;
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    if (method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PATCH,DELETE", "access-control-allow-headers": "content-type" });
      return res.end();
    }
    try {
      if ((path === "/" || path === "/dashboard.html") && method === "GET") {
        const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
        return res.end(html);
      }
      if (path === "/health") return json(res, 200, { ok: true, service: "clientdesk" });
      if (path === "/api/stats") return json(res, 200, store.stats());
      if (path === "/api/prices" && method === "GET") return json(res, 200, loadPrices());
      if (path === "/api/settings" && method === "GET") return json(res, 200, getSettings(store));
      if (path === "/api/settings" && (method === "PATCH" || method === "POST"))
        return json(res, 200, updateSettings(store, await readBody(req)));
      if (path === "/api/leads" && method === "GET") return json(res, 200, store.listLeads());
      const leadMatch = path.match(/^\/api\/leads\/(\d+)$/);
      if (leadMatch && method === "GET") {
        const lead = store.getLead(Number(leadMatch[1]));
        if (!lead) return json(res, 404, { error: "lead not found" });
        return json(res, 200, { ...lead, quotes: store.quotesForLead(lead.id), history: store.leadHistory(lead.email) });
      }
      const leadHistoryMatch = path.match(/^\/api\/leads\/(\d+)\/history$/);
      if (leadHistoryMatch && method === "GET") {
        const lead = store.getLead(Number(leadHistoryMatch[1]));
        if (!lead) return json(res, 404, { error: "lead not found" });
        return json(res, 200, store.leadHistory(lead.email));
      }
      if (path === "/api/history" && method === "GET") {
        const email = url.searchParams.get("email") ?? "";
        if (!EMAIL_RE.test(email)) return json(res, 400, { error: "valid email query required" });
        return json(res, 200, store.leadHistory(email));
      }
      if (path === "/api/reports/weekly" && method === "GET") {
        const days = Number(url.searchParams.get("days") ?? 7);
        const nowParam = url.searchParams.get("now");
        const now = nowParam ? new Date(nowParam) : new Date();
        if (Number.isNaN(now.getTime())) return json(res, 400, { error: "invalid now" });
        return json(res, 200, weeklyReport(store, days, now));
      }
      // Knowledge base CRUD + search
      if (path === "/api/kb" && method === "GET") return json(res, 200, store.listKb());
      if (path === "/api/kb/search" && method === "GET")
        return json(res, 200, searchKb(store, url.searchParams.get("q") ?? ""));
      if (path === "/api/kb" && method === "POST") {
        const b = await readBody(req);
        if (!b.title?.trim() || !b.content?.trim()) return json(res, 400, { error: "title and content required" });
        return json(res, 201, store.createKb({ title: b.title.trim(), content: b.content.trim(), tags: String(b.tags ?? "") }));
      }
      const kbMatch = path.match(/^\/api\/kb\/(\d+)$/);
      if (kbMatch && method === "GET") {
        const e = store.getKb(Number(kbMatch[1]));
        return e ? json(res, 200, e) : json(res, 404, { error: "kb entry not found" });
      }
      if (kbMatch && (method === "PATCH" || method === "POST")) {
        const b = await readBody(req);
        const e = store.updateKb(Number(kbMatch[1]), { title: b.title, content: b.content, tags: b.tags });
        return e ? json(res, 200, e) : json(res, 404, { error: "kb entry not found" });
      }
      if (kbMatch && method === "DELETE")
        return store.deleteKb(Number(kbMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: "kb entry not found" });
      // Reply templates CRUD + render
      if (path === "/api/templates" && method === "GET") return json(res, 200, store.listTemplates());
      if (path === "/api/templates" && method === "POST") {
        const b = await readBody(req);
        if (!b.name?.trim() || !b.body?.trim() || !b.category?.trim()) return json(res, 400, { error: "name, category and body required" });
        if (b.language && !["roman-urdu", "english"].includes(b.language)) return json(res, 400, { error: "language invalid" });
        return json(res, 201, store.createTemplate({ name: b.name.trim(), language: b.language ?? "english", category: b.category.trim(), body: b.body }));
      }
      const tplRender = path.match(/^\/api\/templates\/(\d+)\/render$/);
      if (tplRender && method === "POST") {
        const t = store.getTemplate(Number(tplRender[1]));
        if (!t) return json(res, 404, { error: "template not found" });
        const b = await readBody(req);
        const lead = b.leadId ? store.getLead(Number(b.leadId)) : null;
        const vars = { ...(lead ? leadVars(lead) : {}), ...(b.vars ?? {}) };
        return json(res, 200, { templateId: t.id, text: renderTemplate(t.body, vars) });
      }
      const tplMatch = path.match(/^\/api\/templates\/(\d+)$/);
      if (tplMatch && method === "GET") {
        const t = store.getTemplate(Number(tplMatch[1]));
        return t ? json(res, 200, t) : json(res, 404, { error: "template not found" });
      }
      if (tplMatch && (method === "PATCH" || method === "POST")) {
        const b = await readBody(req);
        if (b.language && !["roman-urdu", "english"].includes(b.language)) return json(res, 400, { error: "language invalid" });
        const t = store.updateTemplate(Number(tplMatch[1]), { name: b.name, language: b.language, category: b.category, body: b.body });
        return t ? json(res, 200, t) : json(res, 404, { error: "template not found" });
      }
      if (tplMatch && method === "DELETE")
        return store.deleteTemplate(Number(tplMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: "template not found" });
      // No-reply reminder drafts
      if (path === "/api/reminders" && method === "GET") return json(res, 200, store.listReminders());
      const remAction = path.match(/^\/api\/reminders\/(\d+)\/(approve|reject)$/);
      if (remAction && method === "POST") {
        const id = Number(remAction[1]);
        return json(res, 200, remAction[2] === "approve" ? await approveReminder(store, mail, id) : rejectReminder(store, id));
      }
      if (path === "/api/inquiries" && method === "POST") {
        const body = await readBody(req) as Inquiry;
        if (!body.fromEmail || !body.body) return json(res, 400, { error: "fromEmail and body required" });
        if (!EMAIL_RE.test(body.fromEmail)) return json(res, 400, { error: "invalid fromEmail" });
        const result = processInquiry(store, {
          threadId: body.threadId ?? `thread-${Date.now()}`,
          fromName: body.fromName ?? "Client", fromEmail: body.fromEmail,
          subject: body.subject ?? "", body: body.body,
          receivedAt: body.receivedAt ?? new Date().toISOString(),
        });
        result.emailAlertSent = await notifyHotLead(store, mail, result);
        return json(res, 201, result);
      }
      if (path === "/api/watch" && method === "POST") {
        return json(res, 200, await watchOnce(store, mail));
      }
      const quoteAction = path.match(/^\/api\/quotes\/(\d+)\/(approve|reject|edit)$/);
      if (quoteAction && method === "POST") {
        const id = Number(quoteAction[1]);
        if (quoteAction[2] === "approve") return json(res, 200, await approveQuote(store, mail, calendar, id));
        if (quoteAction[2] === "reject") return json(res, 200, rejectQuote(store, id));
        const body = await readBody(req);
        if (!body.draftText) return json(res, 400, { error: "draftText required" });
        return json(res, 200, editQuote(store, id, body.draftText));
      }
      if (path === "/api/followups" && method === "GET") return json(res, 200, url.searchParams.get("due") === "1" ? dueFollowups(store) : store.listFollowups());
      if (path === "/api/scheduler/run" && method === "POST") return json(res, 200, runSchedulerOnce(store));
      const fuDone = path.match(/^\/api\/followups\/(\d+)\/done$/);
      if (fuDone && method === "POST") { store.completeFollowup(Number(fuDone[1])); return json(res, 200, { ok: true }); }
      if (path === "/api/alerts" && method === "GET") return json(res, 200, store.listAlerts());
      const alertRead = path.match(/^\/api\/alerts\/(\d+)\/read$/);
      if (alertRead && method === "POST") { store.markAlertRead(Number(alertRead[1])); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: "not found", path });
    } catch (e: any) {
      const msg = e?.message ?? "error";
      const status = /not found/.test(msg) ? 404 : /already|rejected|cannot/.test(msg) ? 409 : /invalid|required|too large|must be/.test(msg) ? 400 : 500;
      return json(res, status, { error: msg });
    }
  });
}
