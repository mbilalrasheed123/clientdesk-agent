import { aiMode } from "./gemini.ts";
import type { Store } from "./store.ts";

// Public, read-only, redacted view of the REAL dashboard for judges.
// Allowlist only: aggregate counts, status distribution, system status and
// recent activity as type/status/time. Names, emails, subjects, bodies,
// draft content, prices and settings never leave the server.
const LEAD_STATUSES = ["new", "qualifying", "quoted", "approved", "sent", "rejected", "closed", "spam"];
const CAMPAIGN_STATUSES = ["draft", "approved", "sending", "sent", "paused"];
const RECIPIENT_STATUSES = ["pending", "sent", "failed", "bounced", "replied", "opted_out", "skipped"];

function distribution(values: string[], allowed: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) if (allowed.includes(v)) out[v] = (out[v] ?? 0) + 1;
  return out;
}

export function publicSnapshot(store: Store) {
  const leads = store.visibleLeads();
  const leadIds = new Set(leads.map((l) => l.id));
  const quotes = store.listQuotes().filter((q) => leadIds.has(q.leadId));
  const campaigns = store.listCampaigns();
  const recipientRows = store.db
    .prepare("SELECT status, COUNT(*) c FROM campaign_recipients GROUP BY status").all() as any[];
  const recipients: Record<string, number> = {};
  for (const r of recipientRows)
    if (RECIPIENT_STATUSES.includes(r.status)) recipients[r.status] = Number(r.c);
  const recent = [...leads]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 8)
    .map((l) => ({
      type: l.status === "spam" ? "Spam filtered" : "Lead qualified",
      score: ["hot", "warm", "cold"].includes(l.score) ? l.score : "cold",
      status: LEAD_STATUSES.includes(l.status) ? l.status : "new",
      time: String(l.updatedAt ?? "").slice(0, 16).replace("T", " ") + " UTC",
    }));
  return {
    generatedAt: new Date().toISOString(),
    system: {
      gmail: (process.env.CONNECTOR_MODE ?? "mock") === "gmail" ? "Connected" : "Demo mode",
      gemini: aiMode() === "gemini" ? "Live" : "Mock mode",
      approvalGate: "On — nothing sends without owner approval",
    },
    leads: {
      total: leads.length,
      hot: leads.filter((l) => l.score === "hot" && l.status !== "spam").length,
      warm: leads.filter((l) => l.score === "warm" && l.status !== "spam").length,
      cold: leads.filter((l) => l.score === "cold" && l.status !== "spam").length,
      spam: leads.filter((l) => l.status === "spam").length,
      byStatus: distribution(leads.map((l) => l.status), LEAD_STATUSES),
    },
    draftsWaiting: quotes.filter((q) => q.status === "draft").length,
    pendingFollowups: store.listFollowups().filter((f) => !f.done && leadIds.has(f.leadId)).length,
    unreadAlerts: store.listAlerts().filter((a) => !a.read && leadIds.has(a.leadId)).length,
    campaigns: {
      total: campaigns.length,
      byStatus: distribution(campaigns.map((c) => c.status), CAMPAIGN_STATUSES),
      recipients,
    },
    recent,
  };
}

export function renderPublicDemo(template: string, store: Store): string {
  const json = JSON.stringify(publicSnapshot(store)).replace(/</g, "\\u003c");
  return template.replace("/*__LIVE_SNAPSHOT__*/null", json);
}
