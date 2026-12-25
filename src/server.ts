import { readFileSync } from "node:fs";
import { createApi } from "./api.ts";
import { makeConnectors } from "./connectors.ts";
import { Store } from "./store.ts";
import { startScheduler } from "./scheduler.ts";
import type { Inquiry } from "./types.ts";

const port = Number(process.env.PORT ?? 8787);
let seed: Inquiry[] = [];
try { seed = JSON.parse(readFileSync(new URL("../demo/sample-inquiries.json", import.meta.url), "utf8")); } catch {}
const { mail, calendar } = makeConnectors(process.env.CONNECTOR_MODE ?? "mock", seed);
const store = new Store();
startScheduler(store);
createApi({ store, mail, calendar }).listen(port, () => {
  console.log(`ClientDesk backend on http://localhost:${port} (connector=${process.env.CONNECTOR_MODE ?? "mock"})`);
});
