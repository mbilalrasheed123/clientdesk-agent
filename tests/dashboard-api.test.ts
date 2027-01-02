import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.ts";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { processInquiry } from "../src/pipeline.ts";
import { Store } from "../src/store.ts";

test("dashboard API: demo leads/quotes/alerts/followups hidden, real visible", async () => {
  const store = new Store(":memory:");
  processInquiry(store, { threadId: "demo-1", fromName: "Sara Khan", fromEmail: "sara@example.com",
    subject: "Business website", body: "Business website chahiye, budget Rs 40000, 2 weeks, Lahore.",
    receivedAt: "2027-01-01T00:00:00Z" });
  const mail = new MockMailConnector();
  const server = createApi({ store, mail, calendar: new MockCalendarConnector() });
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const stats = await (await fetch(`${base}/api/stats`)).json();
    assert.equal(stats.leads, 0);
    assert.equal(stats.demoLeads, 1);
    assert.equal(stats.hot, 0);
    assert.deepEqual(stats.pipelineValue, {});
    assert.equal((await (await fetch(`${base}/api/leads`)).json()).length, 0);
    assert.equal((await (await fetch(`${base}/api/quotes`)).json()).length, 0);
    assert.equal((await (await fetch(`${base}/api/alerts`)).json()).length, 0);
    assert.equal((await (await fetch(`${base}/api/followups`)).json()).length, 0);
    // includeDemo still shows archived/demo proof, nothing deleted
    assert.equal((await (await fetch(`${base}/api/leads?includeDemo=1`)).json()).length, 1);
    assert.equal(store.archiveDemoLeads(), 1);
    assert.equal(store.listLeads().length, 1);
    // dashboard html is Terracotta Studio with campaigns section
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /Terracotta Studio/);
    assert.match(html, /Campaigns \/ Email List/);
    assert.match(html, /#C2410C/);
    // campaign send blocked before approval through API too
    const created = await (await fetch(`${base}/api/campaigns`, { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "T", recipientsText: "ali@shop.pk, Ali, Ali Store, Grocery, Lahore" }) })).json();
    const send = await fetch(`${base}/api/campaigns/${created.campaign.id}/send`, { method: "POST" });
    assert.equal(send.status, 409);
    assert.equal(mail.sent.length, 0);
  } finally { server.close(); }
});
