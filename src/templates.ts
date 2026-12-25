import type { Lang, Lead, ReplyTemplate } from "./types.ts";
import type { Store } from "./store.ts";

/** Render {{placeholder}} template. Unknown placeholders become empty, never left raw. */
export function renderTemplate(body: string, vars: Record<string, string | number | null | undefined>): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
    const v = vars[key];
    return v === null || v === undefined ? "" : String(v);
  }).replace(/[ \t]+\n/g, "\n").trim();
}

export function findTemplate(store: Store, category: string, language: Lang): ReplyTemplate | null {
  const all = store.listTemplates();
  return all.find((t) => t.category === category && t.language === language)
    ?? all.find((t) => t.category === category) ?? null;
}

export function leadVars(lead: Lead, extra: Record<string, string | number | null | undefined> = {}) {
  return {
    name: lead.name, email: lead.email, project: lead.project ?? "website",
    budget: lead.budget ?? "", timeline: lead.timeline ?? "", city: lead.city ?? "",
    owner: "Muhammad Bilal Rasheed", ...extra,
  };
}
