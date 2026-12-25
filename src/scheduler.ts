import type { Store } from "./store.ts";
import type { Followup } from "./types.ts";

/** Follow-up scheduler logic: due = not done and dueAt <= now. Creates owner alerts once per followup. */
export function dueFollowups(store: Store, now = new Date()): Followup[] {
  return store.listFollowups().filter((f) => !f.done && new Date(f.dueAt) <= now);
}

export function runSchedulerOnce(store: Store, now = new Date()): { due: Followup[]; alertsCreated: number } {
  const due = dueFollowups(store, now);
  let alertsCreated = 0;
  const existing = new Set(store.listAlerts().map((a) => a.message));
  for (const f of due) {
    const msg = `⏰ Follow-up due: ${f.title} (due ${f.dueAt})`;
    if (!existing.has(msg)) { store.createAlert(f.leadId, "followup-due", msg); alertsCreated++; }
  }
  return { due, alertsCreated };
}

export function startScheduler(store: Store, intervalMs = 60_000): NodeJS.Timeout {
  const t = setInterval(() => { try { runSchedulerOnce(store); } catch {} }, intervalMs);
  t.unref?.();
  return t;
}
