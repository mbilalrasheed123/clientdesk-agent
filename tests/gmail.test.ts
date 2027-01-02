import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GmailMailConnector, buildRawMessage, gmailConfigFromEnv, messageToInquiry, parseFrom,
} from "../src/gmail.ts";

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64")
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

test("gmail config: missing env names only, no secret echo", () => {
  assert.throws(() => gmailConfigFromEnv({}), /GMAIL_CLIENT_ID/);
  const cfg = gmailConfigFromEnv({
    GMAIL_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "refresh",
  });
  assert.equal(cfg.userId, "me");
  assert.equal(cfg.maxResults, 20);
});

test("parseFrom and messageToInquiry extract inquiry", () => {
  assert.deepEqual(parseFrom('"Sara Khan" <Sara@Example.com>'), { name: "Sara Khan", email: "sara@example.com" });
  const inquiry = messageToInquiry({
    id: "m1", threadId: "t1",
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: "Sara Khan <sara@example.com>" },
        { name: "Subject", value: "Restaurant website" },
        { name: "Date", value: "Thu, 01 Jan 2027 10:00:00 +0500" },
      ],
      parts: [
        { mimeType: "text/plain", body: { data: b64url("Assalam o Alaikum, restaurant website chahiye, budget Rs 40,000, 2 weeks.") } },
        { mimeType: "text/html", body: { data: b64url("<p>html version</p>") } },
      ],
    },
  });
  assert.equal(inquiry.threadId, "t1");
  assert.equal(inquiry.fromEmail, "sara@example.com");
  assert.match(inquiry.body, /budget Rs 40,000/);
});

test("buildRawMessage is base64url MIME", () => {
  const raw = buildRawMessage("sara@example.com", "Quote", "Assalam o Alaikum");
  const decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  assert.match(decoded, /To: sara@example\.com/);
  assert.match(decoded, /Assalam o Alaikum/);
  assert.doesNotMatch(raw, /[+/=]/);
});

test("connector refreshes token, lists inbox, sends only when called", async () => {
  const calls: string[] = [];
  const fetchFn = async (url: any, init: any = {}) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("oauth2.googleapis.com/token")) {
      assert.match(String(init.body), /grant_type=refresh_token/);
      return { ok: true, status: 200, json: async () => ({ access_token: "at", expires_in: 3600 }) };
    }
    assert.equal(init.headers.authorization, "Bearer at");
    if (u.includes("/messages?")) {
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m1" }] }) };
    }
    if (u.includes("/messages/send")) {
      const payload = JSON.parse(init.body);
      assert.equal(payload.threadId, "t1");
      assert.ok(payload.raw);
      return { ok: true, status: 200, json: async () => ({ id: "sent1" }) };
    }
    return {
      ok: true, status: 200,
      json: async () => ({
        id: "m1", threadId: "t1",
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Sara Khan <sara@example.com>" },
            { name: "Subject", value: "Website" },
          ],
          body: { data: b64url("Website chahiye") },
        },
      }),
    };
  };
  const mail = new GmailMailConnector(
    { clientId: "id", clientSecret: "s", refreshToken: "r", userId: "me", query: "in:inbox", maxResults: 5, ownerEmail: "" },
    fetchFn as any,
  );
  const inquiries = await mail.listInquiries();
  assert.equal(inquiries.length, 1);
  assert.equal(inquiries[0].fromEmail, "sara@example.com");
  const sent = await mail.sendEmail("sara@example.com", "Quote", "Draft", "t1");
  assert.equal(sent.messageId, "sent1");
  assert.equal(calls.filter((c) => c.includes("oauth2")).length, 1); // token cached
});
