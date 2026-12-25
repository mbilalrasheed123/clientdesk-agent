import { readFileSync } from "node:fs";
import { MockCalendarConnector, MockMailConnector } from "./connectors.ts";
import { approveQuote, processInquiry } from "./pipeline.ts";
import { Store } from "./store.ts";
import type { Inquiry } from "./types.ts";

const seed: Inquiry[] = JSON.parse(readFileSync(new URL("../demo/sample-inquiries.json", import.meta.url), "utf8"));
const store = new Store(":memory:");
const mail = new MockMailConnector(seed);
const calendar = new MockCalendarConnector();

for (const inquiry of seed) {
  const r = processInquiry(store, inquiry);
  console.log(`\n— ${r.lead.name}: ${r.lead.summary}`);
  if (r.quote) console.log(`  Quote draft #${r.quote.id} (${r.quote.status}): ${r.quote.amount} ${r.quote.currency} — NOT sent, approval gate par ruka hai.`);
  if (r.clarifyDraft) console.log(`  Clarifying draft: ${r.clarifyDraft.split("\n")[2]}`);
  if (r.alert) console.log(`  ${r.alert}`);
}
const first = store.listLeads().find((l) => store.quotesForLead(l.id).length);
if (first) {
  const q = store.quotesForLead(first.id)[0];
  const done = await approveQuote(store, mail, calendar, q.id);
  console.log(`\nApproved quote #${q.id} -> sent to ${first.email}, follow-up: ${done.followupTitle}`);
}
console.log("\nStats:", store.stats());
