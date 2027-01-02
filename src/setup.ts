import { createHash, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GmailConfig } from "./gmail.ts";

/**
 * One-time private Gmail setup form.
 *
 * Ho asked for "bas wo screen do jahan me secrets paste kar sakoon" instead
 * of a terminal. Safety layers, all required together:
 *   1. Sprite URL itself is private (Fly auth, admins only) — only Ho's
 *      signed-in browser can even reach this page.
 *   2. A one-time setup token in the link (?k=...). The token lives only in
 *      a chmod-600 file on the Sprite (.setup-token, gitignored), never in
 *      this repo. No token file = form does not exist (404).
 *   3. Credentials are verified against Google BEFORE saving; a wrong
 *      paste saves nothing and the form stays open for a retry.
 *   4. On success the .env is written atomically (chmod 600), the token
 *      file is deleted, and the form is permanently closed (410). If a
 *      .env with Gmail values already exists the form is closed too.
 * Values are never logged, echoed, or returned in any response.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ENV_PATH = join(ROOT, ".env");
export const SETUP_TOKEN_PATH = join(ROOT, ".setup-token");

export interface SetupInput {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  ownerEmail: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Google OAuth values: letters/digits plus - _ . / + = @ : — no spaces,
// quotes, $, backticks or # (those would break or inject into .env).
const VALUE_RE = /^[A-Za-z0-9._\-/+@:=]+$/;

export function validateSetupInput(body: any): SetupInput {
  const clientId = String(body?.clientId ?? "").trim();
  const clientSecret = String(body?.clientSecret ?? "").trim();
  const refreshToken = String(body?.refreshToken ?? "").trim();
  const ownerEmail = String(body?.ownerEmail ?? "").trim().toLowerCase();
  const fields: [string, string][] = [
    ["Client ID", clientId],
    ["Client Secret", clientSecret],
    ["Refresh Token", refreshToken],
  ];
  for (const [label, value] of fields) {
    if (!value) throw new Error(`${label} is empty. Please paste the value and select Save again.`);
    if (value.length > 512 || !VALUE_RE.test(value))
      throw new Error(`${label} was not pasted correctly. Please copy the complete value and paste it again.`);
  }
  if (!EMAIL_RE.test(ownerEmail)) throw new Error("Owner email sahi likho.");
  return { clientId, clientSecret, refreshToken, ownerEmail };
}

export function setupConfig(input: SetupInput): GmailConfig {
  return {
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    refreshToken: input.refreshToken,
    userId: "me",
    query: "in:inbox newer_than:14d",
    maxResults: 20,
    ownerEmail: input.ownerEmail,
  };
}

export function buildEnvContent(input: SetupInput): string {
  return [
    "CONNECTOR_MODE=gmail",
    `OWNER_EMAIL=${input.ownerEmail}`,
    `GMAIL_CLIENT_ID=${input.clientId}`,
    `GMAIL_CLIENT_SECRET=${input.clientSecret}`,
    `GMAIL_REFRESH_TOKEN=${input.refreshToken}`,
    "",
  ].join("\n");
}

export function envAlreadyConfigured(envPath: string = ENV_PATH): boolean {
  try {
    if (!existsSync(envPath)) return false;
    return /^GMAIL_REFRESH_TOKEN=.+/m.test(readFileSync(envPath, "utf8"));
  } catch {
    return false;
  }
}

export function readSetupToken(tokenPath: string = SETUP_TOKEN_PATH): string | null {
  try {
    const t = readFileSync(tokenPath, "utf8").trim();
    return t.length >= 24 ? t : null;
  } catch {
    return null;
  }
}

export function tokenMatches(expected: string | null, given: string | null | undefined): boolean {
  if (!expected || !given) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(String(given)).digest();
  return timingSafeEqual(a, b);
}

/** "open" = form usable, "closed" = already set up, "absent" = no token. */
export function setupState(
  tokenPath: string = SETUP_TOKEN_PATH,
  envPath: string = ENV_PATH,
): "open" | "closed" | "absent" {
  if (envAlreadyConfigured(envPath)) return "closed";
  return readSetupToken(tokenPath) ? "open" : "absent";
}

export function saveSetupEnv(
  input: SetupInput,
  envPath: string = ENV_PATH,
  tokenPath: string = SETUP_TOKEN_PATH,
): void {
  const tmp = `${envPath}.tmp-${process.pid}`;
  writeFileSync(tmp, buildEnvContent(input), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, envPath);
  chmodSync(envPath, 0o600);
  // One-time: burn the setup token so the form can never be used again.
  try { rmSync(tokenPath, { force: true }); } catch {}
}

export function setupPageHtml(ownerEmail: string): string {
  const safeEmail = ownerEmail.replace(/[<>&"']/g, "");
  return `<!doctype html>
<html lang="ur">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>ClientDesk — Gmail Setup</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 24px 16px; background: #0f1115; color: #f2f4f8; }
  main { max-width: 520px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { color: #aab3c5; line-height: 1.5; margin: 0 0 20px; }
  label { display: block; font-weight: 600; margin: 18px 0 6px; }
  input { width: 100%; padding: 14px; font-size: 16px; border-radius: 10px; border: 1px solid #2a3040; background: #171b24; color: #f2f4f8; }
  button { width: 100%; margin-top: 26px; padding: 16px; font-size: 17px; font-weight: 700; border: 0; border-radius: 10px; background: #f5c518; color: #111; }
  button:disabled { opacity: .55; }
  #msg { margin-top: 18px; padding: 14px; border-radius: 10px; display: none; line-height: 1.5; }
  #msg.err { display: block; background: #3a1620; color: #ffb4c0; }
  #msg.ok { display: block; background: #123324; color: #a7e8c5; }
  a { color: #f5c518; }
</style>
</head>
<body>
<main>
  <h1>ClientDesk — Gmail Setup</h1>
  <p>Paste the three values below and select Save. This private page can be used once and will then close automatically.</p>
  <form id="f" autocomplete="off">
    <label for="ownerEmail">Your Gmail inbox</label>
    <input id="ownerEmail" type="email" value="${safeEmail}" autocomplete="off">
    <label for="clientId">1. Client ID</label>
    <input id="clientId" type="password" autocomplete="off" placeholder="Paste here">
    <label for="clientSecret">2. Client Secret</label>
    <input id="clientSecret" type="password" autocomplete="off" placeholder="Paste here">
    <label for="refreshToken">3. Refresh Token</label>
    <input id="refreshToken" type="password" autocomplete="off" placeholder="Paste here">
    <button id="btn" type="submit">Save</button>
  </form>
  <div id="msg"></div>
</main>
<script>
  var k = new URLSearchParams(location.search).get("k") || "";
  var f = document.getElementById("f"), btn = document.getElementById("btn"), msg = document.getElementById("msg");
  f.addEventListener("submit", async function (e) {
    e.preventDefault();
    btn.disabled = true; btn.textContent = "Verifying...";
    msg.className = ""; msg.textContent = "";
    try {
      var r = await fetch("/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          k: k,
          ownerEmail: document.getElementById("ownerEmail").value,
          clientId: document.getElementById("clientId").value,
          clientSecret: document.getElementById("clientSecret").value,
          refreshToken: document.getElementById("refreshToken").value
        })
      });
      var data = await r.json().catch(function () { return {}; });
      if (r.ok && data.ok) {
        document.getElementById("clientId").value = "";
        document.getElementById("clientSecret").value = "";
        document.getElementById("refreshToken").value = "";
        f.style.display = "none";
        msg.className = "ok";
        msg.innerHTML = "Done. Gmail is connected and this setup page is now closed. <a href='/'>Open the dashboard</a>";
      } else {
        msg.className = "err";
        msg.textContent = data.error || "The values could not be saved. Please try again.";
        btn.disabled = false; btn.textContent = "Save";
      }
    } catch (err) {
      msg.className = "err";
      msg.textContent = "A network error occurred. Please select Save again.";
      btn.disabled = false; btn.textContent = "Save";
    }
  });
</script>
</body>
</html>`;
}
