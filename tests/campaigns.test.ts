import { test } from "node:test";
import assert from "node:assert/strict";
import { MockMailConnector } from "../src/connectors.ts";
import { Store } from "../src/store.ts";
import {
  approveCampaign, createCampaign, markCampaignReply, optOutEmail,
  parseRecipientList, sendCampaignBatch, validateRecipients,
} from "../src/campaigns.ts";
import { processInquiry } from "../src/pipeline.ts";

test("campaign import: CSV + paste parse, duplicate/invalid/opt-out filtered", () => {
  const csv = "email,name,company,business,city\n" +
    "a@shop.pk,Ali,Ali Store,Grocery,Lahore\n" +
    "A@shop.pk,Ali Again,Ali Store,Grocery,Lahore\n" +
    "not-an-email,Bad,,,\n" +
    "b@clinic.pk,Dr B,B Clinic,Dental,Karachi";
  const parsed = parseRecipientList(csv);
  assert.equal(parsed.length, 4);
  const checked = validateRecipients(parsed, new Set(["b@clinic.pk"]));
  assert.equal(checked.valid.length, 1);
  assert.deepEqual(checked.duplicates, ["a@shop.pk"]);
  assert.deepEqual(checked.invalid, ["not-an-email"]);
  assert.deepEqual(checked.optedOut, ["b@clinic.pk"]);
  const pasted = parseRecipientList("Sara <sara@salon.pk>\nplain@x.pk, Plain Name, Plain Co");
  assert.equal(pasted[0].email, "sara@salon.pk");
  assert.equal(pasted[1].company, "Plain Co");
});

test("campaign: personalised draft + opt-out line, no send before Ho approval", async () => {
  const store = new Store(":memory:");
  const mail = new MockMailConnector();
  const { campaign, recipients } = createCampaign(store, {
    name: "Lahore shops",
    recipientsText: "ali@shop.pk, Ali, Ali Store, Grocery, Lahore\nsara@salon.pk, Sara, Sara Salon, Salon, Lahore",
  });
  assert.equal(campaign.status, "draft");
  assert.match(recipients[0].draftBody, /Ali Store/);
  assert.match(recipients[0].draftBody, /STOP/);
  assert.match(recipients[0].draftSubject, /Ali Store/);
  await assert.rejects(() => sendCampaignBatch(store, mail, campaign.id), /not approved/);
  assert.equal(mail.sent.length, 0);
});

test("campaign: approved paced batch respects batchSize + daily limit, tracks sent/failed", async () => {
  const store = new Store(":memory:");
  const mail = new MockMailConnector();
  const list = Array.from({ length: 5 }, (_, i) => `u${i}@biz.pk, User${i}, Biz${i}, Retail, Lahore`).join("\n");
  const { campaign } = createCampaign(store, { name: "Batch", recipientsText: list, batchSize: 2, dailyLimit: 3, delaySeconds: 0 });
  approveCampaign(store, campaign.id);
  const r1 = await sendCampaignBatch(store, mail, campaign.id);
  assert.equal(r1.sent, 2); assert.equal(r1.remaining, 3);
  const r2 = await sendCampaignBatch(store, mail, campaign.id);
  assert.equal(r2.sent, 1); // daily limit 3 reached
  assert.equal(mail.sent.length, 3);
  assert.equal(store.listCampaignRecipients(campaign.id).filter((r) => r.status === "sent").length, 3);
});

test("campaign: opt-out blocks future sends; reply becomes a lead", async () => {
  const store = new Store(":memory:");
  const mail = new MockMailConnector();
  optOutEmail(store, "stop@biz.pk");
  const { campaign, import: imp, recipients } = createCampaign(store, {
    name: "Reply test",
    recipientsText: "stop@biz.pk, Stop, Stop Co, Retail, Lahore\nok@biz.pk, Ok, Ok Co, Retail, Lahore",
  });
  assert.deepEqual(imp.optedOut, ["stop@biz.pk"]);
  assert.equal(recipients.length, 1);
  approveCampaign(store, campaign.id);
  await sendCampaignBatch(store, mail, campaign.id);
  assert.equal(mail.sent.length, 1);
  const replied = markCampaignReply(store, recipients[0].id, "Price bhej dein");
  assert.equal(replied.status, "replied");
  assert.ok(replied.leadId);
  const lead = store.getLead(replied.leadId!)!;
  assert.equal(lead.email, "ok@biz.pk");
  assert.equal(lead.source, "campaign");
  assert.equal(store.visibleLeads().some((l) => l.id === lead.id), true);
});

test("demo separation: example.com leads hidden from production stats, pipeline value real", () => {
  const store = new Store(":memory:");
  processInquiry(store, { threadId: "demo-9", fromName: "Sara Khan", fromEmail: "sara@example.com",
    subject: "Business website", body: "Business website chahiye, budget Rs 40000, 2 weeks, Lahore.",
    receivedAt: "2027-01-01T00:00:00Z" });
  processInquiry(store, { threadId: "gmail-1", fromName: "Real", fromEmail: "real@shop.pk",
    subject: "Business website", body: "Business website chahiye, budget Rs 40000, 2 weeks, Lahore.",
    receivedAt: "2027-01-01T00:00:00Z" });
  const stats = store.stats();
  assert.equal(stats.leads, 1);
  assert.equal(stats.demoLeads, 1);
  assert.equal(stats.hot, 1);
  assert.equal(stats.pipelineValue.PKR, 40000);
  assert.equal(store.visibleLeads().length, 1);
  assert.equal(store.archiveDemoLeads(), 1);
  assert.equal(store.listLeads().length, 2); // archived, never deleted
});

test("campaign upgrade: contact fields, preview sample, Gemini draft, bounce + follow-up gate", async () => {
  const { campaignPreview, createCampaignWithAi, createFollowupCampaign, markCampaignBounce } = await import("../src/campaigns.ts");
  const store = new Store(":memory:");
  const mail = new MockMailConnector();
  const text = "email,name,company,business,city,website,source,problem\n" +
    "a@clinic.pk,Dr A,A Clinic,Dental,Lahore,,Google Maps,No website found\n" +
    "b@salon.pk,Sara,B Salon,Salon,Karachi,b-salon.pk,Instagram,Prices not clear online\n" +
    "a@clinic.pk,Dup,A Clinic,Dental,Lahore,,Google Maps,Duplicate";
  const preview = campaignPreview(store, { name: "Upgrade", recipientsText: text, dailyLimit: 20, batchSize: 5 });
  assert.equal(preview.validCount, 2);
  assert.equal(preview.duplicates.length, 1);
  assert.equal(preview.sample.length, 2);
  assert.match(preview.sample[0].body, /STOP/);
  const fakeGemini = async (c: any) => ({ subject: `A website idea for ${c.company}`,
    body: `Hello ${c.name},\n\nFor your ${c.business} business in ${c.city}, ${c.problem.toLowerCase()} can make it harder for customers to enquire. Would you like a short plan?\n\nKind regards,\nMuhammad Bilal Rasheed`,
    model: "test" });
  const { campaign, recipients } = await createCampaignWithAi(store,
    { name: "Upgrade", recipientsText: text, dailyLimit: 20, batchSize: 5, delaySeconds: 0 }, fakeGemini as any);
  assert.equal(recipients[0].website, "");
  assert.equal(recipients[0].source, "Google Maps");
  assert.equal(recipients[0].problem, "No website found");
  assert.equal(recipients[0].draftSource, "gemini");
  assert.match(recipients[0].draftBody, /Dental/);
  assert.doesNotMatch(recipients[0].draftBody, /Rs|PKR|\$/);
  await assert.rejects(() => sendCampaignBatch(store, mail, campaign.id), /not approved/);
  approveCampaign(store, campaign.id);
  await sendCampaignBatch(store, mail, campaign.id);
  assert.equal(mail.sent.length, 2);
  markCampaignBounce(store, recipients[1].id);
  const follow = createFollowupCampaign(store, campaign.id);
  assert.equal(follow.campaign.status, "draft");
  assert.equal(follow.campaign.kind, "followup");
  assert.equal(follow.recipients.length, 1);
  assert.equal(follow.recipients[0].email, "a@clinic.pk");
  await assert.rejects(() => sendCampaignBatch(store, mail, follow.campaign.id), /not approved/);
});
