import { test } from "node:test";
import assert from "node:assert/strict";
import { qualifyWithGemini } from "../src/gemini.ts";
import { loadPrices } from "../src/prices.ts";

const inquiry = {
  threadId: "g1", fromName: "Sara Khan", fromEmail: "sara@example.com",
  subject: "Restaurant website",
  body: "Mujhe Lahore mein restaurant website chahiye, budget Rs 40,000 hai, 3 weeks mein chahiye.",
  receivedAt: "2026-12-31T00:00:00Z",
};

function fakeFetch(draft: string) {
  return async (url: any, init?: any) => {
    if (String(url).endsWith("/v1/gateway/list")) {
      return Response.json({ connections: [{ provider: "gemini", gateway_base_url: "https://api.sprites.dev/v1/gateway/gemini/TEST" }] });
    }
    assert.match(String(url), /\/v1beta\/models\/.+:generateContent$/);
    assert.equal(init.headers["content-type"], "application/json");
    assert.equal(init.headers.Authorization, undefined); // key stays with gateway
    const payload = {
      projectType: "Restaurant website", serviceKey: "business",
      budget: "Rs 40,000", timeline: "3 weeks", city: "Lahore",
      language: "roman-urdu", score: "hot", missing: [],
      summary: "Restaurant website in Lahore, budget and timeline stated.",
      quoteDraft: draft, clarifyingQuestion: null,
    };
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
      modelVersion: "gemini-test",
    });
  };
}

test("Gemini via Sprites connector qualifies and drafts with exact price", async () => {
  const r = await qualifyWithGemini(inquiry, loadPrices(), fakeFetch(
    "Assalamualaikum Sara Khan,\n\nRestaurant website ka quote Rs 40,000 hai. Terms: 50% advance / 50% launch.\n\nMuhammad Bilal Rasheed\nmuhammadbilalrasheed.online",
  ) as any);
  assert.equal(r.qualification.score, "hot");
  assert.equal(r.qualification.serviceKey, "business");
  assert.match(r.quoteDraft ?? "", /Rs 40,000/);
  assert.equal(r.model, "gemini-test");
});

test("draft with invented price is rejected", async () => {
  const r = await qualifyWithGemini(inquiry, loadPrices(), fakeFetch(
    "Hello Sara, special price Rs 25,000 only.",
  ) as any);
  assert.equal(r.quoteDraft, null);
});
