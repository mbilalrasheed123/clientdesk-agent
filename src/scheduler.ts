import type { Store } from "./store.ts";
import type { Followup, ReminderDraft } from "./types.ts";
import { getSettings } from "./settings.ts";
import { findTemplate, leadVars, renderTemplate } from "./templates.ts";

/** Follow-up scheduler: due = not done and dueAt <= now (default followupDays=2 after quote sent). */
export function dueFollowups(store: Store, now = new Date()): Followup[] {
  return store.listFollowups().filter((f) => !f.done && new Date(f.dueAt) <= now);
}

/**
 * Creates owner alerts once per due followup, plus a no-reply reminder DRAFT
 * when the client has not replied since the followup was created.
 * Reminder never sends here — approveReminder() is the only send path.
 */
export function runSchedulerOnce(store: Store, now = new Date()): { due: Followup[]; alertsCreated: number; remindersCreated: number; reminderDrafts: ReminderDraft[] } {
  const due = dueFollowups(store, now);
  let alertsCreated = 0;
  const reminderDrafts: ReminderDraft[] = [];
  const existing = new Set(store.listAlerts().map((a) => a.message));
  const settings = getSettings(store);
  for (const f of due) {
    const lead = store.getLead(f.leadId);
    let reminder: ReminderDraft | null = store.reminderForFollowup(f.id);
    if (!reminder && settings.noReplyReminder && lead && lead.status === "sent") {
      const events = store.listEvents(lead.email);
      const sentEvent = [...events].reverse().find((e) => e.kind === "quote_sent" && e.leadId === lead.id);
      const replied = events.some(
        (e) => e.kind === "inquiry_received" && (sentEvent ? e.id > sentEvent.id : new Date(e.createdAt) > new Date(f.createdAt)));
      if (!replied) {
        const tpl = findTemplate(store, "followup", "english");
        const body = tpl ? renderTemplate(tpl.body, leadVars(lead))
          : `Hello ${lead.name},\n\nI wanted to follow up on the quote for your ${lead.project ?? "project"}. Please let me know if you have any questions.\n\nKind regards,\nMuhammad Bilal Rasheed`;
        reminder = store.createReminder(lead.id, f.id, body);
        reminderDrafts.push(reminder);
        store.recordEvent(lead.email, lead.id, "reminder_created", `No-reply reminder draft #${reminder.id} created (2-day follow-up)`);
      }
    }
    const msg = `⏰ Follow-up due: ${f.title} (due ${f.dueAt})${reminder ? ` — reminder draft #${reminder.id} is ready for approval` : ""}`;
    if (!existing.has(msg)) { store.createAlert(f.leadId, "followup-due", msg); alertsCreated++; }
  }
  return { due, alertsCreated, remindersCreated: reminderDrafts.length, reminderDrafts };
}

export function startScheduler(store: Store, intervalMs = 60_000): NodeJS.Timeout {
  const t = setInterval(() => { try { runSchedulerOnce(store); } catch {} }, intervalMs);
  t.unref?.();
  return t;
}
