import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../src/api.ts";
import { MockCalendarConnector, MockMailConnector } from "../src/connectors.ts";
import { Store } from "../src/store.ts";
import { validateSetupInput } from "../src/setup.ts";

const TOKEN = "test-setup-token-0123456789abcdef";

async function withServer(verifyOk: boolean, fn: (base: string, dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "clientdesk-setup-"));
  const envPath = join(dir, ".env");
  const tokenPath = join(dir, ".setup-token");
  writeFileSync(tokenPath, TOKEN, { mode: 0o600 });
  const server = createApi({
    store: new Store(":memory:"),
    mail: new MockMailConnector(),
    calendar: new MockCalendarConnector(),
    setupEnvPath: envPath,
    setupTokenPath: tokenPath,
    setupVerify: async () => {
      if (!verifyOk) throw new Error("Google ne values accept nahi keen (invalid_grant).");
    },
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  try { await fn(`http://127.0.0.1:${port}`, dir); }
  finally { server.close(); }
}

const goodBody = {
  k: TOKEN,
  ownerEmail: "micleofficials@gmail.com",
  clientId: "123-abc.apps.googleusercontent.com",
  clientSecret: "GOCSPX-testsecret",
  refreshToken: "1//0testrefreshtoken",
};

test("validateSetupInput rejects empty/injection values", () => {
  assert.throws(() => validateSetupInput({ ...goodBody, refreshToken: "" }), /Refresh Token/);
  assert.throws(() => validateSetupInput({ ...goodBody, clientSecret: 'x"\nEVIL=1' }), /Client Secret/);
  assert.throws(() => validateSetupInput({ ...goodBody, ownerEmail: "nope" }), /email/);
});

test("setup form: token gate, save, then permanently closed", async () => {
  await withServer(true, async (base, dir) => {
    // No/wrong token: form does not exist
    assert.equal((await fetch(`${base}/setup`)).status, 404);
    assert.equal((await fetch(`${base}/setup?k=wrong`)).status, 404);
    // Right token: form with three paste boxes
    const page = await fetch(`${base}/setup?k=${TOKEN}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Client ID/);
    assert.match(html, /Client Secret/);
    assert.match(html, /Refresh Token/);
    // Save
    const save = await fetch(`${base}/setup`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(goodBody),
    });
    assert.equal(save.status, 200);
    assert.deepEqual(await save.json(), { ok: true, connectorMode: "gmail" });
    // .env written chmod 600 with gmail mode; token burned
    const env = readFileSync(join(dir, ".env"), "utf8");
    assert.match(env, /CONNECTOR_MODE=gmail/);
    assert.match(env, /GMAIL_REFRESH_TOKEN=1\/\/0testrefreshtoken/);
    assert.equal(statSync(join(dir, ".env")).mode & 0o777, 0o600);
    assert.equal(existsSync(join(dir, ".setup-token")), false);
    // Settings now report gmail; form closed forever (410), even with token
    const settings = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(settings.connectorMode, "gmail");
    assert.equal((await fetch(`${base}/setup?k=${TOKEN}`)).status, 410);
    const again = await fetch(`${base}/setup`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(goodBody),
    });
    assert.equal(again.status, 410);
  });
});

test("setup form: failed Google verify saves nothing, form stays open", async () => {
  await withServer(false, async (base, dir) => {
    const save = await fetch(`${base}/setup`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(goodBody),
    });
    assert.equal(save.status, 400); // sanitized Google error, nothing saved
    assert.equal(existsSync(join(dir, ".env")), false);
    assert.equal(existsSync(join(dir, ".setup-token")), true);
    assert.equal((await fetch(`${base}/setup?k=${TOKEN}`)).status, 200);
  });
});

test("setup form: sprites.app Origin behind proxy accepted, foreign Origin rejected", async () => {
  await withServer(true, async (base, dir) => {
    // Foreign origin: still blocked, nothing saved
    const evil = await fetch(`${base}/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example.com" },
      body: JSON.stringify(goodBody),
    });
    assert.equal(evil.status, 403);
    assert.equal(existsSync(join(dir, ".env")), false);
    // Ho's real case: browser Origin is the public sprites.app host while
    // the server sees an internal Host (127.0.0.1 here) — must save.
    const save = await fetch(`${base}/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://clientdesk-b7q3o.sprites.app" },
      body: JSON.stringify(goodBody),
    });
    assert.equal(save.status, 200);
    assert.equal(existsSync(join(dir, ".env")), true);
  });
});
