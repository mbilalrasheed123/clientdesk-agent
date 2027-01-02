import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../src/api.ts";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { processInquiry } from "../src/pipeline.ts";
import { Store } from "../src/store.ts";

test("public demo is live redacted read-only; real dashboard/API/actions require owner auth", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clientdesk-auth-"));
  const claimPath = join(dir, ".admin-claim-token");
  writeFileSync(claimPath, "claim-test-token", { mode: 0o600 });
  const store = new Store(":memory:");
  // A real-looking lead that must never appear on the public surface.
  processInquiry(store, { threadId: "real-1", fromName: "Real Person", fromEmail: "real@private-business.pk",
    subject: "Website", body: "Business website chahiye, budget Rs 40000, 2 weeks, Lahore.",
    receivedAt: "2027-01-01T00:00:00Z" });
  const mail = new MockMailConnector();
  const server = createApi({ store, mail, calendar: new MockCalendarConnector(),
    auth: { require: true, token: "admin-test-token", claimPath,
      passwordPath: join(dir, ".admin-password.json"),
      sessionSecretPath: join(dir, ".session-secret"),
      tokenPath: join(dir, ".admin-token") } });
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    // Public demo: live redacted aggregates from the real dashboard, but no
    // private fields and no API calls/actions in the page.
    const demo = await fetch(`${base}/demo`);
    assert.equal(demo.status, 200);
    const demoHtml = await demo.text();
    assert.match(demoHtml, /Live data · read-only · redacted/);
    assert.match(demoHtml, /Terracotta Studio/);
    assert.match(demoHtml, /Approval gate/);
    assert.match(demoHtml, /"total":1/); // real aggregate count is shown
    assert.match(demoHtml, /Lead qualified/); // redacted recent activity
    assert.doesNotMatch(demoHtml, /real@private-business\.pk|Real Person|Business website chahiye/);
    assert.doesNotMatch(demoHtml, /fetch\(|\/api\//);
    // Minimal health only.
    const health = await (await fetch(`${base}/health`)).json();
    assert.deepEqual(health, { ok: true, service: "clientdesk", demo: "/demo" });
    // Root sends public visitors to the demo, not the real dashboard.
    const root = await fetch(`${base}/`, { redirect: "manual" });
    assert.equal(root.status, 302);
    assert.equal(root.headers.get("location"), "/demo");
    // Every real data/action route is 401 without auth.
    for (const [method, path] of [
      ["GET", "/api/leads"], ["GET", "/api/stats"], ["GET", "/api/settings"],
      ["GET", "/api/quotes"], ["GET", "/api/campaigns"], ["GET", "/api/alerts"],
      ["GET", "/api/followups"], ["GET", "/api/kb"], ["GET", "/api/templates"],
      ["GET", "/health/full"],
      ["POST", "/api/watch"], ["POST", "/api/inquiries"],
      ["POST", "/api/quotes/1/approve"], ["POST", "/api/campaigns/1/approve"],
      ["POST", "/api/campaigns/1/send"], ["PATCH", "/api/settings"],
      ["POST", "/api/scheduler/run"],
    ] as const) {
      const r = await fetch(`${base}${path}`, { method,
        headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      assert.equal(r.status, 401, `${method} ${path}`);
    }
    assert.equal(mail.sent.length, 0);
    // Wrong bearer rejected, right bearer works.
    assert.equal((await fetch(`${base}/api/leads`, { headers: { authorization: "Bearer wrong" } })).status, 401);
    const leads = await (await fetch(`${base}/api/leads`,
      { headers: { authorization: "Bearer admin-test-token" } })).json();
    assert.equal(leads.length, 1);
    // One-time claim link sets owner password, burns itself, logs owner in.
    assert.equal((await fetch(`${base}/admin/setup?k=wrong`)).status, 404);
    assert.equal((await fetch(`${base}/admin/setup?k=claim-test-token`)).status, 200);
    const setup = await fetch(`${base}/admin/setup`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ k: "claim-test-token", password: "owner-password-123" }) });
    assert.equal(setup.status, 302);
    const cookie = setup.headers.get("set-cookie") ?? "";
    assert.match(cookie, /clientdesk_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.equal((await fetch(`${base}/admin/setup?k=claim-test-token`)).status, 404);
    assert.equal((await fetch(`${base}/api/leads`, { headers: { cookie } })).status, 200);
    // Password login works, wrong password does not.
    const bad = await fetch(`${base}/login`, { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "wrong-password" }) });
    assert.equal(bad.status, 401);
    const good = await fetch(`${base}/login`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "owner-password-123" }) });
    assert.equal(good.status, 302);
    assert.equal(mail.sent.length, 0);
  } finally { server.close(); }
});
