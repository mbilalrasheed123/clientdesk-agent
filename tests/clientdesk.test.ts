import { test } from "node:test";
import assert from "node:assert/strict";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { detectLanguage } from "../src/language.ts";
import { approveQuote, editQuote, processInquiry, rejectQuote, watchOnce } from "../src/pipeline.ts";
import { qualify } from "../src/qualifier.ts";
import { Store } from "../src/store.ts";
import type { Inquiry } from "../src/types.ts";

const hot: Inquiry = { threadId: "t1", fromName: "Ahmed", fromEmail: "a@x.com", subject: "Restaurant website",
  body: "Salam, restaurant website banwani hai. Budget Rs 40000, 2 weeks mein chahiye, Karachi se hon.", receivedAt: "2026-12-26T09:00:00Z" };
const cold: Inquiry = { threadId: "t2", fromName: "Ali", fromEmail: "ali@x.com", subject: "Price", body: "Website ki price kya hai?", receivedAt: "2026-12-26T09:00:00Z" };

test("language lock detection", () => {
  assert.equal(detectLanguage("mujhe website banwani hai"), "roman-urdu");
  assert.equal(detectLanguage("I need a website"), "english");
});

test("qualifier: hot lead extraction", () => {
  const q = qualify(hot);
  assert.equal(q.score, "hot");
  assert.equal(q.serviceKey, "business");
  assert.equal(q.missing.length, 0);
});

test("pipeline: hot -> quote draft, NOT sent, hot alert", () => {
  const store = new Store(":memory:");
  const r = processInquiry(store, hot);
  assert.ok(r.quote);
  assert.equal(r.quote!.status, "draft");
  assert.equal(r.quote!.amount, 40000);
  assert.match(r.quote!.draftText, /Rs 40,000/);
  assert.ok(r.alert?.includes("Hot lead"));
  assert.equal(store.listAlerts().length, 1);
});

test("pipeline: cold -> one clarifying question, no quote", () => {
  const store = new Store(":memory:");
  const r = processInquiry(store, cold);
  assert.equal(r.quote, null);
  assert.ok(r.clarifyDraft);
  assert.equal((r.clarifyDraft!.match(/\?/g) ?? []).length, 1);
});

test("approval gate: only approve sends + creates followup", async () => {
  const store = new Store(":memory:");
  const mail = new MockMailConnector();
  const cal = new MockCalendarConnector();
  const r = processInquiry(store, hot);
  assert.equal(mail.sent.length, 0);
  const done = await approveQuote(store, mail, cal, r.quote!.id);
  assert.equal(mail.sent.length, 1);
  assert.equal(done.quote.status, "sent");
  assert.equal(store.listFollowups().length, 1);
  assert.equal(cal.events.length, 1);
  await assert.rejects(() => approveQuote(store, mail, cal, r.quote!.id), /already sent/);
});

test("reject/edit guards", () => {
  const store = new Store(":memory:");
  const r = processInquiry(store, hot);
  const edited = editQuote(store, r.quote!.id, "Edited draft");
  assert.equal(edited.draftText, "Edited draft");
  assert.equal(rejectQuote(store, r.quote!.id).status, "rejected");
});

test("watcher processes new threads once", async () => {
  const store = new Store(":memory:");
  const mail = new MockMailConnector([hot, cold]);
  assert.equal((await watchOnce(store, mail)).length, 2);
  assert.equal((await watchOnce(store, mail)).length, 0);
});
