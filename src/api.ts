import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { loadPrices } from "./prices.ts";
import { approveQuote, editQuote, processInquiry, rejectQuote, watchOnce } from "./pipeline.ts";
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
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PATCH", "access-control-allow-headers": "content-type" });
      return res.end();
    }
    try {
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
        return json(res, 200, { ...lead, quotes: store.quotesForLead(lead.id) });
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
