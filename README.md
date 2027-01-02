# ClientDesk

**Your AI-powered client inquiry desk.** ClientDesk runs on a Fly.io Sprite, reads
business inquiries from Gmail, qualifies each lead and drafts a priced quote reply
with Google Gemini through a Sprites connector — and stops at a human approval gate.
Nothing is ever sent without the owner's explicit approval.

- **Live demo:** https://clientdesk-b7q3o.sprites.app/demo — a live, read-only,
  redacted view of the real dashboard (real counts; names, emails and message
  content hidden) plus a clearly labelled fictional sample workflow.
- **Owner dashboard:** password-protected. Real leads, drafts, campaigns and
  send actions exist only behind owner login.

## What it does

1. **Reads Gmail inquiries** and filters spam into a separate bucket.
2. **Qualifies leads** (hot / warm / cold) with Gemini via the Sprites connector
   gateway — the Gemini key lives in the connector, never in this repo or on the
   Sprite. A rule-based fallback keeps the pipeline working if Gemini is down.
3. **Drafts quote replies** using only the owner's fixed price list
   (`data/price-list.json`). Prices are never invented; an exact-price guard
   rejects drafts that do not match the list.
4. **Approval gate:** every quote, reminder and campaign email waits in the
   dashboard. The owner can edit, approve or reject. Approval is the only send
   path, and the gate cannot be disabled in settings.
5. **Follow-ups and alerts:** hot-lead alerts, post-quote follow-up reminders
   (also approval-gated), and a weekly report.
6. **Email-list campaigns:** import a recipient list (paste or CSV) with name,
   company, business, city, website, source and problem fields. Duplicates,
   invalid addresses and opted-out contacts are separated automatically. Each
   recipient gets a personalised draft; the owner previews samples, approves the
   campaign, and sending runs in paced batches under a daily limit with an
   opt-out line in every email. Replies become leads, bounces are tracked, and
   follow-ups go only to non-repliers — again only after approval.

## Architecture

```
Gmail inbox ──► Fly Sprite (ClientDesk server)
                  │  qualify + draft
                  ▼
             Sprites connector gateway ──► Google Gemini
                  │
                  ▼
        Owner dashboard (password-protected)
        review / edit / approve ──► send via Gmail
        public /demo = live counts, redacted, read-only
```

- Zero-dependency Node.js (>= 22) server; SQLite via `node:sqlite`.
- `src/gemini.ts` — Gemini through the Sprites connector, exact-price guard,
  rule-based fallback.
- `src/gmail.ts` — Gmail read/send (manual OAuth, owner-supplied credentials
  stored only in the Sprite environment).
- `src/pipeline.ts` — inquiry processing; `approveQuote` is the only send path.
- `src/campaigns.ts` — list import, validation, personalised drafts, paced
  batch sending, opt-out / bounce / reply tracking.
- `src/auth.ts` — owner password (scrypt), session cookie, claim-token setup.
- `src/public-demo.ts` — redacted live snapshot for the public demo.
- `dashboard.html` / `demo.html` — professional English UI, mobile-first with
  bottom navigation, desktop sidebar.
- `tests/` — Node test suite covering the pipeline, campaigns, auth and demo.

## Run locally

```bash
npm test        # test suite (mock AI, no network, no email sent)
npm run demo    # sample inquiries through the pipeline
npm start       # server on http://localhost:8787
```

Configuration is via environment variables; see `.env.example` for names only.
Never commit real values. Gmail setup is documented in `docs/GMAIL-SETUP.md`.

## Safety rules

- The approval gate is the product: the agent qualifies and drafts; only an
  explicit owner approve action sends email.
- No invented prices, claims or reviews. Sample data is always labelled.
- No secrets in this repo. Connector credentials stay with Fly's gateway;
  Gmail credentials stay in the Sprite environment.
- Private inbox data is never exposed on the public demo.
