import type { KbEntry } from "./types.ts";
import type { Store } from "./store.ts";

const STOP = new Set("the a an and or to of for in on is are i we you my our your me hai hain kya kia mujhe chahiye website site web".split(" "));
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));

/** Keyword search over KB title/tags/content. Returns best matches first. */
export function searchKb(store: Store, query: string, limit = 3): KbEntry[] {
  const q = new Set(tokens(query));
  if (!q.size) return [];
  return store.listKb()
    .map((e) => {
      const title = new Set(tokens(e.title));
      const tags = new Set(tokens(e.tags));
      const content = new Set(tokens(e.content));
      let score = 0;
      for (const t of q) {
        if (title.has(t)) score += 3;
        if (tags.has(t)) score += 2;
        if (content.has(t)) score += 1;
      }
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.id - b.e.id)
    .slice(0, limit)
    .map((x) => x.e);
}

/** Short KB snippet safe to append to a draft (no extra question marks in clarifying drafts). */
export function kbSnippet(entries: KbEntry[], maxChars = 280): string {
  if (!entries.length) return "";
  const text = entries.map((e) => `${e.title}: ${e.content}`).join(" ").replace(/\s+/g, " ").trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trim()}…` : text;
}
