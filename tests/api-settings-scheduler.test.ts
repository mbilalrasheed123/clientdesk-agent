import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.ts";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { processInquiry, approveQuote } from "../src/pipeline.ts";
import { runSchedulerOnce, dueFollowups } from "../src/scheduler.ts";
import { getSettings, updateSettings } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import type { Inquiry } from "../src/types.ts";

const hot: Inquiry = { threadId: "t9", fromName: "Ahmed", fromEmail: "a@x.com", subject: "Restaurant website",
  body: "Salam, restaurant website banwani hai. Budget Rs 40000, 2 weeks mein chahiye, Karachi se hon.", receivedAt: "2026-12-26T09:00:00Z" };

test("settings: defaults, patch, approvalGate cannot disable, validation", () => {
  const s = new Store(":memory:");
  assert.equal(getSettings(s).followupDays, 2);
  assert.equal(updateSettings(s, { followupDays: 5, approvalGate: false }).followupDays, 5);
  assert.equal(getSettings(s).approvalGate, true);
  assert.throws(() => updateSettings(s, { followupDays: 99 }), /1-30/);
});

test("scheduler: due followups alert once only", async () => {
  const s = new Store(":memory:");
  const r = processInquiry(s, hot);
  await approveQuote(s, new MockMailConnector(), new MockCalendarConnector(), r.quote!.id);
  assert.equal(dueFollowups(s).length, 0);
  const future = new Date(Date.now() + 3 * 864e5);
  assert.equal(runSchedulerOnce(s, future).alertsCreated, 1);
  assert.equal(runSchedulerOnce(s, future).alertsCreated, 0);
});

test("send failure rolls quote back to draft", async () => {
  const s = new Store(":memory:");
  const r = processInquiry(s, hot);
  const badMail = { listInquiries: async () => [], sendEmail: async () => { throw new Error("connector down"); } };
  await assert.rejects(() => approveQuote(s, badMail as any, new MockCalendarConnector(), r.quote!.id), /connector down/);
  assert.equal(s.getQuote(r.quote!.id)!.status, "draft");
});

test("api: health, inquiry validation, settings patch, 404/409", async () => {
  const store = new Store(":memory:");
  const server = createApi({ store, mail: new MockMailConnector(), calendar: new MockCalendarConnector() });
  await new Promise<void>((res) => server.listen(0, res));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await (await fetch(`${base}/health`)).json()).ok, true);
    let r = await fetch(`${base}/api/inquiries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fromEmail: "bad", body: "hi" }) });
    assert.equal(r.status, 400);
    r = await fetch(`${base}/api/inquiries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(hot) });
    assert.equal(r.status, 201);
    const created = await r.json();
    r = await fetch(`${base}/api/settings`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ followupDays: 3 }) });
    assert.equal((await r.json()).followupDays, 3);
    r = await fetch(`${base}/api/leads/9999`); assert.equal(r.status, 404);
    r = await fetch(`${base}/api/quotes/${created.quote.id}/approve`, { method: "POST" }); assert.equal(r.status, 200);
    r = await fetch(`${base}/api/quotes/${created.quote.id}/approve`, { method: "POST" }); assert.equal(r.status, 409);
    r = await fetch(`${base}/api/scheduler/run`, { method: "POST" }); assert.equal(r.status, 200);
  } finally { server.close(); }
});
