import type { Store } from "./store.ts";

/** Weekly report: last `days` days (default 7) ending at `now`. Pure read, no sending. */
export function weeklyReport(store: Store, days = 7, now = new Date()) {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("days must be 1-90");
  const end = now;
  const start = new Date(end.getTime() - days * 864e5);
  const inWindow = (iso: string) => { const t = new Date(iso); return t >= start && t <= end; };

  const allLeads = store.listLeads();
  const leads = allLeads.filter((l) => inWindow(l.createdAt));
  const quotes = store.listQuotes().filter((q) => inWindow(q.createdAt));
  const followups = store.listFollowups().filter((f) => inWindow(f.dueAt));
  const alerts = store.listAlerts().filter((a) => inWindow(a.createdAt));

  const countBy = <T,>(items: T[], key: (x: T) => string | null) => {
    const out: Record<string, number> = {};
    for (const i of items) { const k = key(i); if (k) out[k] = (out[k] ?? 0) + 1; }
    return out;
  };
  const pipelineValue: Record<string, number> = {};
  for (const q of quotes.filter((q) => ["draft", "approved", "sent"].includes(q.status))) {
    pipelineValue[q.currency] = (pipelineValue[q.currency] ?? 0) + q.amount;
  }
  const sent = quotes.filter((q) => q.status === "sent").length;
  const emailCounts = countBy(allLeads, (l) => l.email.toLowerCase());
  const returningClients = new Set(leads.filter((l) => (emailCounts[l.email.toLowerCase()] ?? 0) > 1).map((l) => l.email.toLowerCase())).size;
  const spam = leads.filter((l) => l.status === "spam").length;

  const metrics = {
    leads: leads.length,
    byScore: countBy(leads, (l) => l.score),
    byStatus: countBy(leads, (l) => l.status),
    spamFiltered: spam,
    returningClients,
    quotes: quotes.length,
    quotesByStatus: countBy(quotes, (q) => q.status),
    quotesSent: sent,
    conversionPct: leads.length ? Math.round((sent / leads.length) * 100) : 0,
    pipelineValue,
    topServices: countBy(leads, (l) => l.project),
    topCities: countBy(leads, (l) => l.city),
    followupsDue: followups.length,
    followupsDone: followups.filter((f) => f.done).length,
    alerts: alerts.length,
    unreadAlerts: alerts.filter((a) => !a.read).length,
  };
  const valueText = Object.entries(pipelineValue).map(([c, v]) => `${c} ${v.toLocaleString("en-US")}`).join(", ") || "0";
  const summaryText = [
    `Weekly report (${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}):`,
    `${metrics.leads} leads (${metrics.byScore.hot ?? 0} hot, ${metrics.byScore.warm ?? 0} warm, ${metrics.byScore.cold ?? 0} cold), ${spam} spam filtered, ${returningClients} returning clients.`,
    `${metrics.quotes} quotes, ${sent} sent, conversion ${metrics.conversionPct}%, pipeline value ${valueText}.`,
    `${metrics.followupsDue} follow-ups due (${metrics.followupsDone} done), ${metrics.unreadAlerts} unread alerts.`,
  ].join("\n");
  return { period: { days, from: start.toISOString(), to: end.toISOString() }, ...metrics, summaryText };
}
