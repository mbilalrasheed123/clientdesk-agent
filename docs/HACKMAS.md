# ClientDesk — Fly.io Hack-mas status

## Honest timeline
- **25 Dec 2026 (prep, before event window):** backend (qualifier, quote
  engine, approval gate, KB, templates, spam filter, scheduler, weekly
  report), React dashboard, tests, demo script. Prepared early at the
  owner's request — stated plainly, not backdated.
- **30 Dec 2026:** Sprite `clientdesk` created and backend deployed
  (service on port 8080, dashboard served at `/`).
- **31 Dec 2026:** Google Workspace connector was not available for this
  org (support ticket T-24926 filed). Owner instead connected the
  **Google Gemini Sprites connector**, granted only to Sprites with the
  `clientdesk` name prefix, entering the API key himself in Fly.
  `src/gemini.ts` now auto-discovers that connector through the gateway
  list endpoint and calls `generateContent` through the gateway — no
  Authorization header from this code, key never on the Sprite.
- **Submission deadline:** 1 January 2027, midnight PST.

## What runs where
- **Sprite** `clientdesk`: this repo, Node backend + dashboard, SQLite.
- **Gemini connector** (Sprites gateway): qualify + quote/clarify draft.
  Model default `gemini-3.5-flash-lite` (`GEMINI_MODEL` to change).
  Price guard: a Gemini draft is used only if it carries the exact
  price-list amount; otherwise the template draft is used. Any gateway
  failure falls back to the rule-based qualifier and the API result
  reports `ai.used=false` with the reason — never a silent fake.
- **Gmail:** live via manual OAuth (owner authorised; credentials only in the Sprite environment). Calendar remains mock.
- **1 Jan 2027:** professional English dashboard (Terracotta Studio), email-list campaigns with approval-gated paced sending, owner-password protection, and a public live redacted demo at `/demo`.

## Approval gate (non-negotiable)
- Inquiry processing never sends. Only `approveQuote` /
  `approveReminder` send, after explicit owner action.
- Settings cannot disable the gate (`approvalGate` always true, tested).
- Prices come only from `data/price-list.json`.

## Remaining before submission
- [x] Sprite created + backend/dashboard deployed
- [x] Gemini Sprites connector connected (owner) + wired + live test
- [ ] Demo access/video approved by owner
- [ ] Share post + form submission approved by owner
- [ ] Submit before 1 Jan 2027 midnight PST

## Public demo safety (2027-01-01)

- Public: `GET /demo` (static, fictional sample data, no API calls, cannot
  send email), `GET /health` (minimal), owner `/login` + one-time
  `/admin/setup` password claim.
- Protected by owner auth whenever auth is configured: real dashboard,
  every `/api/*` route (leads, stats, settings, quotes, campaigns, KB,
  templates, alerts, follow-ups), `/health/full`, Gmail setup, and every
  approve/send/settings/scheduler action.
- Verified by `tests/public-demo-auth.test.ts`: public demo contains no
  real lead and no `/api/` calls; unauthenticated real routes return 401;
  bearer token, one-time claim, password login and session cookie work.
