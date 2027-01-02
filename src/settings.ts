import type { Store } from "./store.ts";
import { aiMode, aiModel } from "./gemini.ts";

export interface Settings {
  connectorMode: string;
  aiMode: string;
  aiProvider: string;
  aiModel: string;
  followupDays: number;
  approvalGate: true; // always on by design, cannot be disabled
  ownerName: string;
  hotAlert: boolean;
  emailAlerts: boolean;
  ownerEmail: string;
  spamFilter: boolean;
  noReplyReminder: boolean;
}

export function getSettings(store: Store): Settings {
  const days = Number(store.getSetting("followupDays") ?? 2);
  return {
    connectorMode: process.env.CONNECTOR_MODE ?? "mock",
    aiMode: aiMode(),
    aiProvider: "Google Gemini via Sprites connector",
    aiModel: aiModel(),
    followupDays: Number.isFinite(days) && days >= 1 && days <= 30 ? days : 2,
    approvalGate: true,
    ownerName: store.getSetting("ownerName") ?? "Muhammad Bilal Rasheed",
    hotAlert: (store.getSetting("hotAlert") ?? "true") !== "false",
    emailAlerts: (store.getSetting("emailAlerts") ?? "true") !== "false",
    ownerEmail: store.getSetting("ownerEmail") ?? process.env.OWNER_EMAIL ?? "",
    spamFilter: (store.getSetting("spamFilter") ?? "true") !== "false",
    noReplyReminder: (store.getSetting("noReplyReminder") ?? "true") !== "false",
  };
}

export function updateSettings(store: Store, patch: Record<string, unknown>): Settings {
  if (patch.followupDays !== undefined) {
    const d = Number(patch.followupDays);
    if (!Number.isInteger(d) || d < 1 || d > 30) throw new Error("followupDays must be 1-30");
    store.setSetting("followupDays", String(d));
  }
  if (patch.ownerName !== undefined) {
    const n = String(patch.ownerName).trim();
    if (!n || n.length > 80) throw new Error("ownerName invalid");
    store.setSetting("ownerName", n);
  }
  if (patch.hotAlert !== undefined) store.setSetting("hotAlert", patch.hotAlert ? "true" : "false");
  if (patch.emailAlerts !== undefined) store.setSetting("emailAlerts", patch.emailAlerts ? "true" : "false");
  if (patch.spamFilter !== undefined) store.setSetting("spamFilter", patch.spamFilter ? "true" : "false");
  if (patch.noReplyReminder !== undefined) store.setSetting("noReplyReminder", patch.noReplyReminder ? "true" : "false");
  if (patch.ownerEmail !== undefined) {
    const e = String(patch.ownerEmail).trim();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("ownerEmail invalid");
    store.setSetting("ownerEmail", e);
  }
  // approvalGate intentionally not patchable
  return getSettings(store);
}
