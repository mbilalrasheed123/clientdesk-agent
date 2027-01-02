import { readFileSync } from "node:fs";
import { MockCalendarConnector, MockMailConnector } from "./connectors.ts";
import { approveQuote, processInquiry } from "./pipeline.ts";
import { notifyHotLead } from "./alerts.ts";
import { updateSettings } from "./settings.ts";
import { weeklyReport } from "./report.ts";
import { Store } from "./store.ts";
import type { Inquiry } from "./types.ts";

const seed: Inquiry[] = JSON.parse(readFileSync(new URL("../demo/sample-inquiries.json", import.meta.url), "utf8"));
const store = new Store(":memory:");
updateSettings(store, { ownerEmail: "owner@example.com" });
const mail = new MockMailConnector(seed);
const calendar = new MockCalendarConnector();

for (const inquiry of seed) {
  const r = processInquiry(store, inquiry);
  console.log(`\n— ${r.lead.name}: ${r.lead.summary}`);
  if (r.quote) console.log(`  Quote draft #${r.quote.id} (${r.quote.status}): ${r.quote.amount} ${r.quote.currency} — NOT sent; it is waiting at the approval gate.`);
  if (r.clarifyDraft) console.log(`  Clarifying draft: ${r.clarifyDraft.split("\n")[2]}`);
  if (r.alert) console.log(`  ${r.alert} (email alert: ${await notifyHotLead(store, mail, r) ? "sent to owner" : "off"})`);
  if (r.spam.isSpam) console.log(`  Spam filtered: ${r.spam.reasons.join(", ")}`);
}
const first = store.listLeads().find((l) => store.quotesForLead(l.id).length);
if (first) {
  const q = store.quotesForLead(first.id)[0];
  const done = await approveQuote(store, mail, calendar, q.id);
  console.log(`\nApproved quote #${q.id} -> sent to ${first.email}, follow-up: ${done.followupTitle}`);
}
console.log("\nStats:", store.stats());
console.log("\n" + weeklyReport(store).summaryText);
