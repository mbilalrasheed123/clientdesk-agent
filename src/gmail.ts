import type { MailConnector } from "./connectors.ts";
import type { Inquiry } from "./types.ts";

/**
 * Manual Gmail wiring (no Sprites connector needed for Gmail).
 *
 * Hack-mas requires at least one Sprites connector; that is the Gemini
 * connector (see src/gemini.ts). Gmail here is plain Gmail API + OAuth2
 * refresh token, so ClientDesk can read real inquiries and send approved
 * quotes. Approval gate is unchanged: sendEmail is only called from
 * approveQuote()/approveReminder() after Ho approves.
 *
 * Secrets come ONLY from environment variables on the Sprite/host.
 * Never put them in this repo, dashboard, chat, or logs:
 *   GMAIL_CLIENT_ID
 *   GMAIL_CLIENT_SECRET
 *   GMAIL_REFRESH_TOKEN
 * Optional:
 *   GMAIL_USER_ID        default "me"
 *   GMAIL_QUERY          default "in:inbox newer_than:14d"
 *   GMAIL_MAX_RESULTS    default 20
 *   OWNER_EMAIL          used to skip own sent mail in inbox scan
 *
 * How Ho gets the refresh token (one time, Ho himself):
 *   1. Google Cloud Console -> new project "ClientDesk"
 *   2. Enable Gmail API
 *   3. OAuth consent screen: External, add own email as test user
 *      (Testing mode refresh tokens expire in 7 days; publish to
 *      Production for a long-lived token, unverified-app warning is OK
 *      for own use)
 *   4. Credentials -> OAuth client ID -> Web application
 *      redirect URI: https://developers.google.com/oauthplayground
 *   5. OAuth Playground: gear -> use own OAuth credentials (client id/secret),
 *      authorize scopes gmail.readonly + gmail.send, exchange code,
 *      copy refresh token
 *   6. Ho pastes the three values himself into Sprite env / host secrets
 *      (never chat). Then set CONNECTOR_MODE=gmail and restart.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://gmail.googleapis.com/gmail/v1";

export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  userId: string;
  query: string;
  maxResults: number;
  ownerEmail: string;
}

export function gmailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GmailConfig {
  const missing = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"]
    .filter((k) => !env[k]?.trim());
  if (missing.length) {
    throw new Error(
      `Gmail not configured: missing env ${missing.join(", ")}. ` +
      "Ho sets these himself in Sprite/host secrets (never chat). See docs/GMAIL-SETUP.md.",
    );
  }
  const max = Number(env.GMAIL_MAX_RESULTS ?? 20);
  return {
    clientId: env.GMAIL_CLIENT_ID!.trim(),
    clientSecret: env.GMAIL_CLIENT_SECRET!.trim(),
    refreshToken: env.GMAIL_REFRESH_TOKEN!.trim(),
    userId: env.GMAIL_USER_ID?.trim() || "me",
    query: env.GMAIL_QUERY?.trim() || "in:inbox newer_than:14d",
    maxResults: Number.isFinite(max) && max >= 1 && max <= 100 ? max : 20,
    ownerEmail: (env.OWNER_EMAIL ?? "").trim().toLowerCase(),
  };
}

function header(headers: any[], name: string): string {
  const h = (headers ?? []).find((x: any) => String(x?.name ?? "").toLowerCase() === name.toLowerCase());
  return String(h?.value ?? "");
}

export function parseFrom(value: string): { name: string; email: string } {
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim().toLowerCase() };
  const email = value.trim().toLowerCase();
  return { name: email, email };
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/** Extract plain-text body from a Gmail API message payload (recursive). */
export function extractBody(payload: any): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  const parts: any[] = payload.parts ?? [];
  for (const p of parts) {
    const t = extractBody(p);
    if (t && p.mimeType === "text/plain") return t;
  }
  for (const p of parts) {
    if (p.mimeType === "text/html" && p.body?.data) return stripHtml(decodeBase64Url(p.body.data));
    const t = extractBody(p);
    if (t) return t;
  }
  if (payload.body?.data) return stripHtml(decodeBase64Url(payload.body.data));
  return "";
}

export function messageToInquiry(msg: any): Inquiry {
  const headers = msg?.payload?.headers ?? [];
  const from = parseFrom(header(headers, "From"));
  const dateRaw = header(headers, "Date");
  const parsed = dateRaw ? new Date(dateRaw) : null;
  return {
    threadId: String(msg?.threadId ?? msg?.id ?? ""),
    fromName: from.name,
    fromEmail: from.email,
    subject: header(headers, "Subject"),
    body: extractBody(msg?.payload) || String(msg?.snippet ?? ""),
    receivedAt: parsed && !Number.isNaN(parsed.getTime())
      ? parsed.toISOString()
      : new Date(Number(msg?.internalDate ?? Date.now())).toISOString(),
  };
}

function encodeBase64Url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function buildRawMessage(to: string, subject: string, body: string): string {
  const mime = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    body,
  ].join("\r\n");
  return encodeBase64Url(mime);
}

export class GmailMailConnector implements MailConnector {
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private config: GmailConfig;
  private fetchFn: typeof fetch;
  constructor(config: GmailConfig, fetchFn: typeof fetch = fetch) {
    this.config = config;
    this.fetchFn = fetchFn;
  }

  private async token(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 60_000) return this.accessToken;
    const res = await this.fetchFn(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        refresh_token: this.config.refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(30000),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      // Do not echo secret-bearing payloads; error code only.
      throw new Error(`Gmail token refresh failed (${res.status}: ${data?.error ?? "unknown"}). Refresh token may be expired/revoked; Ho re-authorizes.`);
    }
    this.accessToken = String(data.access_token);
    this.accessTokenExpiresAt = Date.now() + Number(data.expires_in ?? 3600) * 1000;
    return this.accessToken;
  }

  private async api(path: string, init: RequestInit = {}): Promise<any> {
    const token = await this.token();
    const res = await this.fetchFn(`${API_BASE}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30000),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Gmail API ${res.status}: ${data?.error?.message ?? "request failed"}`);
    return data;
  }

  async listInquiries(): Promise<Inquiry[]> {
    const q = encodeURIComponent(this.config.query);
    const list = await this.api(
      `/users/${encodeURIComponent(this.config.userId)}/messages?q=${q}&maxResults=${this.config.maxResults}`,
    );
    const ids: string[] = (list?.messages ?? []).map((m: any) => String(m.id));
    const inquiries: Inquiry[] = [];
    const seenThreads = new Set<string>();
    for (const id of ids) {
      const msg = await this.api(
        `/users/${encodeURIComponent(this.config.userId)}/messages/${encodeURIComponent(id)}?format=full`,
      );
      const inquiry = messageToInquiry(msg);
      if (!inquiry.threadId || seenThreads.has(inquiry.threadId)) continue;
      if (this.config.ownerEmail && inquiry.fromEmail === this.config.ownerEmail) continue;
      seenThreads.add(inquiry.threadId);
      inquiries.push(inquiry);
    }
    return inquiries;
  }

  async sendEmail(to: string, subject: string, body: string, threadId?: string): Promise<{ messageId: string }> {
    const raw = buildRawMessage(to, subject, body);
    const data = await this.api(`/users/${encodeURIComponent(this.config.userId)}/messages/send`, {
      method: "POST",
      body: JSON.stringify(threadId ? { raw, threadId } : { raw }),
    });
    return { messageId: String(data?.id ?? "") };
  }
}

export function makeGmailConnector(env: NodeJS.ProcessEnv = process.env): GmailMailConnector {
  return new GmailMailConnector(gmailConfigFromEnv(env));
}

/**
 * Verify pasted credentials against Google's token endpoint WITHOUT
 * reading the inbox. Used by the one-time setup form before saving.
 * Error messages carry only Google's error code, never the values.
 */
export async function verifyGmailCredentials(
  config: GmailConfig,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw new Error(
      `Google did not accept the values (${data?.error ?? res.status}). ` +
      "Please copy and paste all three values again, making sure the refresh token is complete.",
    );
  }
}
