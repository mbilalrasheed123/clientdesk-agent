import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { loadPrices } from "./prices.ts";
import { approveQuote, approveReminder, editQuote, processInquiryAI, rejectQuote, rejectReminder, watchOnce } from "./pipeline.ts";
import { aiMode, aiModel } from "./gemini.ts";
import { notifyHotLead } from "./alerts.ts";
import { searchKb } from "./kb.ts";
import { leadVars, renderTemplate } from "./templates.ts";
import { weeklyReport } from "./report.ts";
import type { CalendarConnector, MailConnector } from "./connectors.ts";
import type { Store } from "./store.ts";
import type { Inquiry } from "./types.ts";
import { getSettings, updateSettings } from "./settings.ts";
import { dueFollowups, runSchedulerOnce } from "./scheduler.ts";
import {
  ENV_PATH, SETUP_TOKEN_PATH, readSetupToken, saveSetupEnv, setupConfig,
  setupPageHtml, setupState, tokenMatches, validateSetupInput,
} from "./setup.ts";
import { GmailMailConnector, verifyGmailCredentials, type GmailConfig } from "./gmail.ts";
import { approveCampaign, campaignPreview, createCampaignWithAi, createFollowupCampaign, markCampaignBounce, markCampaignReply, optOutEmail, pauseCampaign, sendCampaignBatch } from "./campaigns.ts";
import { AdminAuth, authPage, type AuthOptions } from "./auth.ts";
import { renderPublicDemo } from "./public-demo.ts";

export interface ApiDeps {
  store: Store; mail: MailConnector; calendar: CalendarConnector;
  // One-time Gmail setup form overrides (tests only; prod uses defaults).
  setupEnvPath?: string;
  setupTokenPath?: string;
  setupVerify?: (config: GmailConfig) => Promise<void>;
  auth?: AuthOptions;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
  res.end(JSON.stringify(body));
}
function html(res: ServerResponse, status: number, body: string, extra: Record<string,string> = {}) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", ...extra });
  res.end(body);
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
  const { store, calendar } = deps;
  let mail = deps.mail; // hot-swapped to Gmail after one-time setup saves
  const setupEnvPath = deps.setupEnvPath ?? ENV_PATH;
  const setupTokenPath = deps.setupTokenPath ?? SETUP_TOKEN_PATH;
  const setupVerify = deps.setupVerify ?? ((cfg: GmailConfig) => verifyGmailCredentials(cfg));
  let setupAttempts = 0;
  let setupWindowStart = Date.now();
  const auth = new AdminAuth(deps.auth);
  let loginAttempts = 0;
  let loginWindowStart = Date.now();
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    if (method === "OPTIONS") { res.writeHead(204); return res.end(); }
    try {
      // ---- Public surface (safe when the Sprite URL is public) ----
      // The public demo shows a server-rendered, read-only, redacted view of
      // the real dashboard (aggregate counts + type/status/time activity
      // only, see src/public-demo.ts) plus a labelled sample flow. It makes
      // no API calls and exposes no names, emails, subjects, bodies, draft
      // content, settings or actions. Everything else needs admin auth
      // whenever auth is configured (production), so real Gmail leads,
      // campaigns, settings and send/approve actions stay private.
      if (path === "/demo" && method === "GET") {
        return html(res, 200,
          renderPublicDemo(readFileSync(new URL("../demo.html", import.meta.url), "utf8"), store));
      }
      if (path === "/health" && method === "GET")
        return json(res, 200, { ok: true, service: "clientdesk", demo: "/demo" });
      if (path === "/login" && method === "GET") {
        if (auth.authorized(req)) { res.writeHead(302, { location: "/" }); return res.end(); }
        const setupHint = auth.passwordSet() ? "" :
          "<p>The owner password has not been set yet. Please use the private setup link first.</p>";
        return html(res, 200, authPage("Owner login",
          `<h1>Owner login</h1><p>The live dashboard, Gmail leads, and campaigns are available to the owner only.</p>${setupHint}
           <form method="post" action="/login"><label>Password</label>
           <input type="password" id="pw" name="password" autocomplete="current-password" required>
           <p style="margin:8px 0 0"><label style="display:inline;font-weight:600;font-size:13px;margin:0"><input type="checkbox" style="width:auto" onclick="document.getElementById('pw').type=this.checked?'text':'password'"> Show password</label></p>
           <button type="submit">Sign in</button></form>
           <p style="margin-top:16px;font-size:14px">Not the owner? <a href="/demo">View the public demo</a></p>`));
      }
      if (path === "/login" && method === "POST") {
        if (Date.now() - loginWindowStart > 15 * 60_000) { loginWindowStart = Date.now(); loginAttempts = 0; }
        if (++loginAttempts > 10) return json(res, 429, { error: "too many login attempts" });
        const raw = await new Promise<string>((resolve) => { let d = ""; req.on("data", (c) => d += c); req.on("end", () => resolve(d)); });
        const password = new URLSearchParams(raw).get("password") ?? "";
        if (!auth.checkPassword(password))
          return html(res, 401, authPage("Owner login",
            `<h1>Owner login</h1><p class="err">Incorrect password.</p>
             <form method="post" action="/login"><label>Password</label>
             <input type="password" id="pw" name="password" autocomplete="current-password" required>
             <p style="margin:8px 0 0"><label style="display:inline;font-weight:600;font-size:13px;margin:0"><input type="checkbox" style="width:auto" onclick="document.getElementById('pw').type=this.checked?'text':'password'"> Show password</label></p>
             <button type="submit">Sign in</button></form><p style="margin-top:16px;font-size:14px">Not the owner? <a href="/demo">View the public demo</a></p>`));
        res.writeHead(302, { location: "/", "set-cookie": auth.sessionCookie() });
        return res.end();
      }
      if (path === "/admin/setup" && method === "GET") {
        if (!auth.claimValid(url.searchParams.get("k"))) return json(res, 404, { error: "not found", path });
        return html(res, 200, authPage("Create owner password",
          `<h1>Create owner password</h1><p>This is a one-time private link. It will close as soon as the password is set.</p>
           <form method="post" action="/admin/setup"><input type="hidden" name="k" value="${url.searchParams.get("k")}">
           <label>New password (at least 10 characters)</label>
           <input type="password" name="password" autocomplete="new-password" minlength="10" required>
           <button type="submit">Set password</button></form>`));
      }
      if (path === "/admin/setup" && method === "POST") {
        const raw = await new Promise<string>((resolve) => { let d = ""; req.on("data", (c) => d += c); req.on("end", () => resolve(d)); });
        const form = new URLSearchParams(raw);
        if (!auth.claimValid(form.get("k"))) return json(res, 404, { error: "not found", path });
        auth.setPassword(form.get("password") ?? "");
        res.writeHead(302, { location: "/", "set-cookie": auth.sessionCookie() });
        return res.end();
      }
      if (path === "/logout" && method === "POST") {
        res.writeHead(302, { location: "/demo", "set-cookie": auth.clearCookie() });
        return res.end();
      }
      // ---- Admin gate: real dashboard + every API/action route ----
      if (auth.enabled() && !auth.authorized(req)) {
        if ((path === "/" || path === "/dashboard.html") && method === "GET") {
          res.writeHead(302, { location: "/demo" }); return res.end();
        }
        return json(res, 401, { error: "owner login required", login: "/login", demo: "/demo" });
      }
      if ((path === "/" || path === "/dashboard.html") && method === "GET") {
        return html(res, 200, readFileSync(new URL("../dashboard.html", import.meta.url), "utf8"));
      }
      if (path === "/health/full" && method === "GET")
        return json(res, 200, { ok: true, service: "clientdesk", ai: { mode: aiMode(), provider: "Google Gemini via Sprites connector", model: aiModel() } });
      // One-time private Gmail setup form (see src/setup.ts for the layers).
      if (path === "/setup" && (method === "GET" || method === "POST")) {
        const state = setupState(setupTokenPath, setupEnvPath);
        const headers = {
          "cache-control": "no-store", "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff", "x-frame-options": "DENY",
        };
        if (state === "absent") return json(res, 404, { error: "not found", path });
        if (state === "closed") {
          res.writeHead(410, { "content-type": "text/html; charset=utf-8", ...headers });
          return res.end("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>ClientDesk Setup</title></head><body style=\"font-family:system-ui,sans-serif;padding:24px\"><h1>Setup complete</h1><p>This page is closed. <a href=\"/\">Open the dashboard</a></p></body></html>");
        }
        if (method === "GET") {
          if (!tokenMatches(readSetupToken(setupTokenPath), url.searchParams.get("k")))
              return json(res, 404, { error: "not found", path });
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
          return res.end(setupPageHtml(process.env.OWNER_EMAIL ?? "micleofficials@gmail.com"));
        }
        // POST: rate-limit, token, same-origin (when browser sends Origin),
        // verify with Google first, then save + burn token + hot-swap.
        if (Date.now() - setupWindowStart > 15 * 60_000) { setupWindowStart = Date.now(); setupAttempts = 0; }
        if (++setupAttempts > 10) return json(res, 429, { error: "Too many attempts. Please try again in 15 minutes." });
        const origin = req.headers.origin;
        if (origin) {
          try {
            // Behind the Sprites proxy the internal Host header is not the
            // public *.sprites.app host the browser sends in Origin, so a
            // plain Origin===Host check 403s Ho's real phone submit
            // (same-origin check, 2027-01-01). Accept the public
            // host via x-forwarded-host, or any *.sprites.app origin; the
            // one-time token + private Sprite URL remain the real gates.
            const originHost = new URL(origin).host;
            const forwardedHost = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
            const allowed =
              originHost === req.headers.host ||
              (forwardedHost !== "" && originHost === forwardedHost) ||
              originHost.endsWith(".sprites.app");
            if (!allowed)
              return json(res, 403, { error: "The request could not be accepted." });
          } catch { return json(res, 403, { error: "The request could not be accepted." }); }
        }
        const body = await readBody(req);
        if (!tokenMatches(readSetupToken(setupTokenPath), body?.k))
            return json(res, 404, { error: "not found", path });
        const input = validateSetupInput(body);
        const config = setupConfig(input);
        await setupVerify(config); // throws sanitized error; nothing saved yet
        saveSetupEnv(input, setupEnvPath, setupTokenPath);
        process.env.CONNECTOR_MODE = "gmail";
        process.env.OWNER_EMAIL = input.ownerEmail;
        process.env.GMAIL_CLIENT_ID = input.clientId;
        process.env.GMAIL_CLIENT_SECRET = input.clientSecret;
        process.env.GMAIL_REFRESH_TOKEN = input.refreshToken;
        mail = new GmailMailConnector(config);
        res.writeHead(200, { "content-type": "application/json", ...headers });
        return res.end(JSON.stringify({ ok: true, connectorMode: "gmail" }));
      }
      if (path === "/api/stats") return json(res, 200, store.stats({ includeDemo: url.searchParams.get("includeDemo") === "1" }));
      if (path === "/api/prices" && method === "GET") return json(res, 200, loadPrices());
      if (path === "/api/settings" && method === "GET") return json(res, 200, getSettings(store));
      if (path === "/api/settings" && (method === "PATCH" || method === "POST"))
        return json(res, 200, updateSettings(store, await readBody(req)));
      if (path === "/api/leads" && method === "GET") return json(res, 200, url.searchParams.get("includeDemo") === "1" ? store.listLeads() : store.visibleLeads());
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
      // Quotes for dashboard Drafts/Approval (visible/real leads only by default)
      if (path === "/api/quotes" && method === "GET") {
        const includeDemo = url.searchParams.get("includeDemo") === "1";
        const leads = includeDemo ? store.listLeads() : store.visibleLeads();
        const byId = new Map(leads.map((l) => [l.id, l]));
        return json(res, 200, store.listQuotes().filter((q) => byId.has(q.leadId))
          .map((q) => ({ ...q, leadName: byId.get(q.leadId)?.name ?? "", leadEmail: byId.get(q.leadId)?.email ?? "" })));
      }
      // No-reply reminder drafts
      if (path === "/api/reminders" && method === "GET") {
        const includeDemo = url.searchParams.get("includeDemo") === "1";
        const ids = new Set((includeDemo ? store.listLeads() : store.visibleLeads()).map((l) => l.id));
        return json(res, 200, store.listReminders().filter((r) => ids.has(r.leadId)));
      }
      const remAction = path.match(/^\/api\/reminders\/(\d+)\/(approve|reject)$/);
      if (remAction && method === "POST") {
        const id = Number(remAction[1]);
        return json(res, 200, remAction[2] === "approve" ? await approveReminder(store, mail, id) : rejectReminder(store, id));
      }
      if (path === "/api/inquiries" && method === "POST") {
        const body = await readBody(req) as Inquiry;
        if (!body.fromEmail || !body.body) return json(res, 400, { error: "fromEmail and body required" });
        if (!EMAIL_RE.test(body.fromEmail)) return json(res, 400, { error: "invalid fromEmail" });
        const result = await processInquiryAI(store, {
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
      if (path === "/api/followups" && method === "GET") {
        const includeDemo = url.searchParams.get("includeDemo") === "1";
        const leads = includeDemo ? store.listLeads() : store.visibleLeads();
        const byId = new Map(leads.map((l) => [l.id, l]));
        const rows = (url.searchParams.get("due") === "1" ? dueFollowups(store) : store.listFollowups())
          .filter((f) => byId.has(f.leadId));
        return json(res, 200, rows.map((f) => ({ ...f, leadName: byId.get(f.leadId)?.name ?? "", leadEmail: byId.get(f.leadId)?.email ?? "" })));
      }
      if (path === "/api/scheduler/run" && method === "POST") return json(res, 200, runSchedulerOnce(store));
      const fuDone = path.match(/^\/api\/followups\/(\d+)\/done$/);
      if (fuDone && method === "POST") { store.completeFollowup(Number(fuDone[1])); return json(res, 200, { ok: true }); }
      if (path === "/api/alerts" && method === "GET") {
        const includeDemo = url.searchParams.get("includeDemo") === "1";
        const ids = new Set((includeDemo ? store.listLeads() : store.visibleLeads()).map((l) => l.id));
        return json(res, 200, store.listAlerts().filter((a) => ids.has(a.leadId)));
      }
      const alertRead = path.match(/^\/api\/alerts\/(\d+)\/read$/);
      if (alertRead && method === "POST") { store.markAlertRead(Number(alertRead[1])); return json(res, 200, { ok: true }); }
      // Email-list campaigns: import preview -> draft -> Ho approve -> paced send.
      if (path === "/api/campaigns/import" && method === "POST") {
        const b = await readBody(req);
        return json(res, 200, campaignPreview(store, { ...b, recipientsText: b.recipientsText ?? b.text ?? "" }));
      }
      if (path === "/api/campaigns" && method === "GET") return json(res, 200, store.listCampaigns());
      if (path === "/api/campaigns" && method === "POST") {
        const b = await readBody(req);
        return json(res, 201, await createCampaignWithAi(store, b));
      }
      if (path === "/api/campaigns/optout" && method === "POST") {
        const b = await readBody(req); optOutEmail(store, b.email ?? "");
        return json(res, 200, { ok: true });
      }
      const campMatch = path.match(/^\/api\/campaigns\/(\d+)$/);
      if (campMatch && method === "GET") {
        const c = store.getCampaign(Number(campMatch[1]));
        if (!c) return json(res, 404, { error: "campaign not found" });
        return json(res, 200, { ...c, recipients: store.listCampaignRecipients(c.id) });
      }
      const campAction = path.match(/^\/api\/campaigns\/(\d+)\/(approve|pause|send|followup)$/);
      if (campAction && method === "POST") {
        const id = Number(campAction[1]);
        if (campAction[2] === "approve") return json(res, 200, approveCampaign(store, id));
        if (campAction[2] === "pause") return json(res, 200, pauseCampaign(store, id));
        if (campAction[2] === "followup") return json(res, 201, createFollowupCampaign(store, id));
        return json(res, 200, await sendCampaignBatch(store, mail, id));
      }
      const recipBounce = path.match(/^\/api\/campaigns\/recipients\/(\d+)\/bounced$/);
      if (recipBounce && method === "POST") {
        const b = await readBody(req);
        return json(res, 200, markCampaignBounce(store, Number(recipBounce[1]), b.error ?? "Email bounced"));
      }
      const recipReply = path.match(/^\/api\/campaigns\/recipients\/(\d+)\/replied$/);
      if (recipReply && method === "POST") {
        const b = await readBody(req);
        return json(res, 200, markCampaignReply(store, Number(recipReply[1]), b.replyText ?? ""));
      }
      return json(res, 404, { error: "not found", path });
    } catch (e: any) {
      const msg = e?.message ?? "error";
      const status = /not found/.test(msg) ? 404 : /already|rejected|cannot|not approved/.test(msg) ? 409 : /invalid|required|too large|must be/.test(msg) ? 400 : 500;
      return json(res, status, { error: msg });
    }
  });
}
