import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.ts";
import { notifyHotLead } from "../src/alerts.ts";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { searchKb } from "../src/kb.ts";
import { approveQuote, approveReminder, processInquiry, watchOnce } from "../src/pipeline.ts";
import { weeklyReport } from "../src/report.ts";
import { runSchedulerOnce } from "../src/scheduler.ts";
import { updateSettings } from "../src/settings.ts";
import { checkSpam } from "../src/spam.ts";
import { Store } from "../src/store.ts";
import { renderTemplate } from "../src/templates.ts";
import type { Inquiry } from "../src/types.ts";

const hot: Inquiry = { threadId: "f1", fromName: "Ahmed", fromEmail: "a@x.com", subject: "Restaurant website",
  body: "Salam, restaurant website banwani hai. Budget Rs 40000, 2 weeks mein chahiye, Karachi se hon.", receivedAt: "2026-12-26T09:00:00Z" };

test("1 email alert: hot lead emails owner once, toggle/ownerEmail respected", async () => {
  const s = new Store(":memory:");
  const mail = new MockMailConnector();
  const r = processInquiry(s, hot);
  assert.equal(await notifyHotLead(s, mail, r), false); // no ownerEmail yet
  updateSettings(s, { ownerEmail: "owner@example.com" });
  assert.equal(await notifyHotLead(s, mail, r), true);
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, "owner@example.com");
  assert.match(mail.sent[0].subject, /Hot lead/);
  assert.equal(await notifyHotLead(s, mail, r), false); // dedupe
  updateSettings(s, { emailAlerts: false });
  const r2 = processInquiry(s, { ...hot, threadId: "f1b", fromEmail: "b@x.com" });
  assert.equal(await notifyHotLead(s, mail, r2), false); // toggle off
  assert.throws(() => updateSettings(s, { ownerEmail: "bad" }), /invalid/);
});

test("1b watcher sends email alert for hot lead", async () => {
  const s = new Store(":memory:");
  updateSettings(s, { ownerEmail: "owner@example.com" });
  const mail = new MockMailConnector([hot]);
  const results = await watchOnce(s, mail);
  assert.equal(results[0].emailAlertSent, true);
  assert.equal(mail.sent[0].to, "owner@example.com");
});

test("2 KB CRUD + search + reply uses KB", () => {
  const s = new Store(":memory:");
  assert.ok(s.listKb().length >= 5); // seeded
  const e = s.createKb({ title: "Delivery time", content: "Business website usually ready in 2 weeks.", tags: "delivery timeline weeks" });
  assert.equal(searchKb(s, "delivery timeline")[0].id, e.id);
  assert.equal(s.updateKb(e.id, { content: "Updated delivery info." })!.content, "Updated delivery info.");
  const r = processInquiry(s, hot);
  assert.ok(r.kbUsed.length > 0);
  assert.ok(r.quote!.draftText.includes("Rs 40,000"));
  assert.equal(s.deleteKb(e.id), true);
  assert.equal(s.getKb(e.id), null);
});

test("3 templates CRUD + render placeholders, seeded ur/en", () => {
  const s = new Store(":memory:");
  assert.ok(s.listTemplates().some((t) => t.language === "roman-urdu" && t.category === "followup"));
  assert.ok(s.listTemplates().some((t) => t.language === "english" && t.category === "quote"));
  const t = s.createTemplate({ name: "Hi", language: "english", category: "greeting", body: "Hello {{name}}, project {{project}} {{missing}}" });
  assert.equal(renderTemplate(t.body, { name: "Ali", project: "store" }), "Hello Ali, project store");
  assert.equal(s.updateTemplate(t.id, { body: "Salam {{name}}" })!.body, "Salam {{name}}");
  assert.equal(s.deleteTemplate(t.id), true);
});

test("4 lead history/memory by email: returning client recognized", async () => {
  const s = new Store(":memory:");
  processInquiry(s, hot);
  const r2 = processInquiry(s, { ...hot, threadId: "f2", subject: "Store bhi chahiye",
    body: "Salam, ab online store bhi banwana hai. Budget Rs 110000, 1 month mein chahiye." });
  assert.equal(r2.returningClient, true);
  assert.equal(r2.previousLeads, 1);
  assert.match(r2.lead.summary, /Returning client/);
  const h = s.leadHistory("A@X.COM");
  assert.equal(h.returningClient, true);
  assert.equal(h.leads.length, 2);
  assert.ok(h.events.some((e) => e.kind === "inquiry_received"));
  assert.ok(h.quotes.length >= 2);
});

test("5 no-reply reminder draft after 2 days, approval-gated send, reply suppresses", async () => {
  const s = new Store(":memory:");
  const mail = new MockMailConnector();
  const r = processInquiry(s, hot);
  await approveQuote(s, mail, new MockCalendarConnector(), r.quote!.id);
  assert.equal(mail.sent.length, 1);
  const future = new Date(Date.now() + 3 * 864e5);
  const run = runSchedulerOnce(s, future);
  assert.equal(run.remindersCreated, 1);
  assert.equal(mail.sent.length, 1); // draft only, NOT sent
  assert.match(run.reminderDrafts[0].body, /follow up/i);
  assert.equal(runSchedulerOnce(s, future).remindersCreated, 0); // once only
  const sent = await approveReminder(s, mail, run.reminderDrafts[0].id);
  assert.equal(sent.status, "sent");
  assert.equal(mail.sent.length, 2);
  await assert.rejects(() => approveReminder(s, mail, sent.id), /already sent/);

  // client replied after quote -> no reminder
  const s2 = new Store(":memory:");
  const r2 = processInquiry(s2, hot);
  await approveQuote(s2, new MockMailConnector(), new MockCalendarConnector(), r2.quote!.id);
  processInquiry(s2, { ...hot, threadId: "reply-1", subject: "Re: quote", body: "Shukriya, quote mil gaya, soch kar batata hon." });
  assert.equal(runSchedulerOnce(s2, future).remindersCreated, 0);
});

test("6 spam filter: spam stored, no quote/alert; legit passes; toggle off", () => {
  const spammy: Inquiry = { threadId: "s1", fromName: "Promo", fromEmail: "promo@x.com", subject: "You won lottery",
    body: "Congratulations you have won free money! Click here https://a.example https://b.example https://c.example unsubscribe", receivedAt: "2026-12-26T09:00:00Z" };
  assert.equal(checkSpam(spammy).isSpam, true);
  assert.equal(checkSpam(hot).isSpam, false);
  const s = new Store(":memory:");
  const r = processInquiry(s, spammy);
  assert.equal(r.spam.isSpam, true);
  assert.equal(r.lead.status, "spam");
  assert.equal(r.quote, null);
  assert.equal(r.alert, null);
  assert.equal(s.stats().spam, 1);
  updateSettings(s, { spamFilter: false });
  const r2 = processInquiry(s, { ...spammy, threadId: "s2" });
  assert.equal(r2.spam.isSpam, false);
});

test("7 weekly report metrics + window", async () => {
  const s = new Store(":memory:");
  const r = processInquiry(s, hot);
  await approveQuote(s, new MockMailConnector(), new MockCalendarConnector(), r.quote!.id);
  processInquiry(s, { threadId: "w2", fromName: "Ali", fromEmail: "ali@x.com", subject: "Price", body: "Website ki price kya hai?", receivedAt: "2026-12-26T09:00:00Z" });
  const report = weeklyReport(s, 7);
  assert.equal(report.leads, 2);
  assert.equal(report.byScore.hot, 1);
  assert.equal(report.quotesSent, 1);
  assert.equal(report.conversionPct, 50);
  assert.equal(report.pipelineValue.PKR, 40000);
  assert.match(report.summaryText, /Weekly report/);
  assert.equal(weeklyReport(s, 7, new Date(Date.now() + 30 * 864e5)).leads, 0);
  assert.throws(() => weeklyReport(s, 0), /1-90/);
});

test("api: kb/templates/history/reminders/weekly endpoints", async () => {
  const store = new Store(":memory:");
  updateSettings(store, { ownerEmail: "owner@example.com" });
  const mail = new MockMailConnector();
  const server = createApi({ store, mail, calendar: new MockCalendarConnector() });
  await new Promise<void>((res) => server.listen(0, res));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const call = async (path: string, method = "GET", body?: any) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    let r = await call("/api/inquiries", "POST", hot);
    assert.equal(r.status, 201);
    assert.equal(r.json.emailAlertSent, true);
    assert.equal(mail.sent[0].to, "owner@example.com");
    const leadId = r.json.lead.id;
    r = await call("/api/kb", "POST", { title: "Warranty", content: "30 days bug-fix support.", tags: "warranty support" });
    assert.equal(r.status, 201);
    const kbId = r.json.id;
    r = await call("/api/kb/search?q=warranty"); assert.equal(r.json[0].id, kbId);
    r = await call(`/api/kb/${kbId}`, "PATCH", { content: "45 days support." }); assert.equal(r.json.content, "45 days support.");
    r = await call(`/api/kb/${kbId}`, "DELETE"); assert.equal(r.json.ok, true);
    r = await call("/api/kb", "POST", { title: "" }); assert.equal(r.status, 400);
    r = await call("/api/templates", "POST", { name: "Greet", language: "roman-urdu", category: "greeting", body: "Salam {{name}}" });
    assert.equal(r.status, 201);
    r = await call(`/api/templates/${r.json.id}/render`, "POST", { leadId });
    assert.equal(r.json.text, "Salam Ahmed");
    r = await call(`/api/leads/${leadId}/history`); assert.equal(r.json.leads.length, 1);
    r = await call("/api/history?email=a@x.com"); assert.equal(r.json.email, "a@x.com");
    r = await call("/api/history?email=bad"); assert.equal(r.status, 400);
    r = await call("/api/reports/weekly?days=7"); assert.equal(r.json.leads, 1);
    r = await call("/api/reminders"); assert.deepEqual(r.json, []);
    r = await call("/api/settings", "PATCH", { emailAlerts: false, spamFilter: true, noReplyReminder: true });
    assert.equal(r.json.emailAlerts, false);
  } finally { server.close(); }
});
