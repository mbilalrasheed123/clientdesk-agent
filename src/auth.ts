import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";

export interface AuthOptions {
  require?: boolean;
  token?: string;
  tokenPath?: string;
  passwordPath?: string;
  claimPath?: string;
  sessionSecret?: string;
  sessionSecretPath?: string;
}

const root = new URL("../", import.meta.url);
const atRoot = (name: string) => new URL(name, root).pathname;

export class AdminAuth {
  private opts: Required<Omit<AuthOptions, "token" | "sessionSecret">> & Pick<AuthOptions, "token" | "sessionSecret">;
  constructor(opts: AuthOptions = {}) {
    this.opts = {
      require: opts.require ?? process.env.CLIENTDESK_REQUIRE_AUTH === "1",
      token: opts.token ?? process.env.CLIENTDESK_ADMIN_TOKEN,
      tokenPath: opts.tokenPath ?? process.env.CLIENTDESK_ADMIN_TOKEN_FILE ?? atRoot(".admin-token"),
      passwordPath: opts.passwordPath ?? process.env.CLIENTDESK_ADMIN_PASSWORD_FILE ?? atRoot(".admin-password.json"),
      claimPath: opts.claimPath ?? process.env.CLIENTDESK_ADMIN_CLAIM_FILE ?? atRoot(".admin-claim-token"),
      sessionSecret: opts.sessionSecret ?? process.env.CLIENTDESK_SESSION_SECRET,
      sessionSecretPath: opts.sessionSecretPath ?? process.env.CLIENTDESK_SESSION_SECRET_FILE ?? atRoot(".session-secret"),
    };
  }
  enabled() {
    // Explicit opt-in only: production server sets CLIENTDESK_REQUIRE_AUTH=1
    // in Gmail mode (see server.ts). File existence alone must not flip
    // tests/other processes into gated mode.
    return this.opts.require || Boolean(this.opts.token);
  }
  private read(path: string) {
    try { return readFileSync(path, "utf8").trim(); } catch { return ""; }
  }
  private equal(a: string, b: string) {
    if (!a || !b) return false;
    const ha = createHmac("sha256", "clientdesk-compare").update(a).digest();
    const hb = createHmac("sha256", "clientdesk-compare").update(b).digest();
    return timingSafeEqual(ha, hb);
  }
  private secret(create = false) {
    if (this.opts.sessionSecret) return this.opts.sessionSecret;
    let s = this.read(this.opts.sessionSecretPath);
    if (!s && create) {
      s = randomBytes(32).toString("base64url");
      writeFileSync(this.opts.sessionSecretPath, s, { mode: 0o600 });
    }
    return s;
  }
  sessionCookie() {
    const secret = this.secret(true);
    const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 7 * 24 * 3600_000 })).toString("base64url");
    const sig = createHmac("sha256", secret).update(payload).digest("base64url");
    return `clientdesk_session=${payload}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${7 * 24 * 3600}`;
  }
  clearCookie() {
    return "clientdesk_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
  }
  authorized(req: IncomingMessage) {
    if (!this.enabled()) return true;
    const bearer = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const token = this.opts.token || this.read(this.opts.tokenPath);
    if (bearer && this.equal(bearer, token)) return true;
    const cookie = String(req.headers.cookie ?? "").split(";").map((x) => x.trim())
      .find((x) => x.startsWith("clientdesk_session="))?.slice("clientdesk_session=".length) ?? "";
    const [payload, sig] = cookie.split(".");
    const secret = this.secret(false);
    if (!payload || !sig || !secret) return false;
    const expected = createHmac("sha256", secret).update(payload).digest("base64url");
    if (!this.equal(sig, expected)) return false;
    try { return Number(JSON.parse(Buffer.from(payload, "base64url").toString()).exp) > Date.now(); }
    catch { return false; }
  }
  claimValid(k: unknown) {
    return typeof k === "string" && this.equal(k, this.read(this.opts.claimPath));
  }
  passwordSet() { return existsSync(this.opts.passwordPath); }
  setPassword(password: string) {
    if (password.length < 10) throw new Error("password must be at least 10 characters");
    const salt = randomBytes(16).toString("base64url");
    const hash = scryptSync(password, salt, 64).toString("base64url");
    writeFileSync(this.opts.passwordPath, JSON.stringify({ salt, hash }), { mode: 0o600 });
    try { rmSync(this.opts.claimPath); } catch {}
    this.secret(true);
  }
  checkPassword(password: string) {
    try {
      const { salt, hash } = JSON.parse(readFileSync(this.opts.passwordPath, "utf8"));
      const got = scryptSync(password, salt, 64).toString("base64url");
      return this.equal(got, hash);
    } catch { return false; }
  }
}

export function authPage(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — ClientDesk</title><style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;background:#F7F4EF;color:#292524}
body{min-height:100vh;display:grid;place-items:center}main{width:100%;max-width:410px;padding:20px}.card{background:#fff;border:1px solid #E7DDD3;border-radius:16px;padding:24px;box-shadow:0 18px 50px #7c2d1214}
.brand{color:#C2410C;font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:12px}h1{margin:14px 0 6px;font-size:24px;letter-spacing:-.01em}p{color:#78716C;line-height:1.55}
label{display:block;font-weight:700;margin:18px 0 8px}input{width:100%;padding:11px 12px;border:1px solid #D6C9BC;border-radius:10px;font-size:16px}
button{width:100%;margin-top:16px;padding:11px;border:0;border-radius:10px;background:#C2410C;color:#fff;font-weight:700;font-size:15px;cursor:pointer}
a{color:#C2410C;font-weight:700}.err{background:#FEF2F2;color:#991B1B;padding:12px;border-radius:12px}
</style></head><body><main><section class="card"><div class="brand"><span style="display:inline-grid;place-items:center;width:30px;height:30px;border-radius:8px;background:#C2410C;color:#fff;font-size:12px;letter-spacing:0;margin-right:8px;vertical-align:-9px">CD</span>ClientDesk</div>${body}</section></main></body></html>`;
}
