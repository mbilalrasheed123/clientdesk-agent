import type { MailConnector } from "./connectors.ts";
import { getSettings } from "./settings.ts";
import type { Store } from "./store.ts";
import type { PipelineResult } from "./pipeline.ts";

/**
 * Feature 1: hot-lead email alert to owner via mail connector (mock in demo).
 * Dashboard alert is created in pipeline; this adds the email copy.
 * Never throws into the inquiry flow; failure becomes a dashboard alert.
 * Sends once per lead (event log dedupe).
 */
export async function notifyHotLead(store: Store, mail: MailConnector, result: PipelineResult): Promise<boolean> {
  const settings = getSettings(store);
  if (!result.alert || result.lead.score !== "hot") return false;
  if (!settings.emailAlerts || !settings.ownerEmail) return false;
  const already = store.listEvents(result.lead.email)
    .some((e) => e.kind === "email_alert_sent" && e.leadId === result.lead.id);
  if (already) return false;
  const subject = `🔥 Hot lead: ${result.lead.name} — ${result.lead.project ?? "project"}`;
  const body = [
    result.alert,
    result.returningClient ? "Returning client — pehle bhi rabta kar chuka hai." : "",
    result.quote ? `Quote draft #${result.quote.id} approval ke liye dashboard mein ready hai. Bina approval client ko kuch nahi gaya.` : "",
    `Client: ${result.lead.email}`,
  ].filter(Boolean).join("\n");
  try {
    await mail.sendEmail(settings.ownerEmail, subject, body);
    store.recordEvent(result.lead.email, result.lead.id, "email_alert_sent", `Hot lead email alert to ${settings.ownerEmail}`);
    return true;
  } catch (e: any) {
    store.createAlert(result.lead.id, "email-alert-failed", `Email alert failed: ${e?.message ?? "error"}`);
    return false;
  }
}
