import { readFileSync } from "node:fs";
import { createApi } from "./api.ts";
import { makeConnectors } from "./connectors.ts";
import { Store } from "./store.ts";
import { startScheduler } from "./scheduler.ts";
import type { Inquiry } from "./types.ts";

const port = Number(process.env.PORT ?? 8787);
// Demo seed ONLY when explicitly requested (CLIENTDESK_DEMO_SEED=1) and
// never in Gmail mode — production dashboard must not show dummy leads.
let seed: Inquiry[] = [];
if (process.env.CLIENTDESK_DEMO_SEED === "1" && (process.env.CONNECTOR_MODE ?? "mock") === "mock") {
  try { seed = JSON.parse(readFileSync(new URL("../demo/sample-inquiries.json", import.meta.url), "utf8")); } catch {}
}
// Real Gmail data on this Sprite: owner auth gate is mandatory, fail closed.
if ((process.env.CONNECTOR_MODE ?? "mock") === "gmail") process.env.CLIENTDESK_REQUIRE_AUTH = "1";
const { mail, calendar } = makeConnectors(process.env.CONNECTOR_MODE ?? "mock", seed);
const store = new Store();
startScheduler(store);
createApi({ store, mail, calendar }).listen(port, () => {
  console.log(`ClientDesk backend on http://localhost:${port} (connector=${process.env.CONNECTOR_MODE ?? "mock"})`);
});
