import type { Store } from "./store.ts";

export interface Settings {
  connectorMode: string;
  followupDays: number;
  approvalGate: true; // always on by design, cannot be disabled
  ownerName: string;
  hotAlert: boolean;
}

export function getSettings(store: Store): Settings {
  const days = Number(store.getSetting("followupDays") ?? 2);
  return {
    connectorMode: process.env.CONNECTOR_MODE ?? "mock",
    followupDays: Number.isFinite(days) && days >= 1 && days <= 30 ? days : 2,
    approvalGate: true,
    ownerName: store.getSetting("ownerName") ?? "Muhammad Bilal Rasheed",
    hotAlert: (store.getSetting("hotAlert") ?? "true") !== "false",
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
  // approvalGate intentionally not patchable
  return getSettings(store);
}
