# ClientDesk — Fly.io Hack-mas status & Sprite plan

## Honest timeline
- **25 Dec 2026 (prep, before event window):** backend (qualifier, quote
  engine, approval gate, KB, templates, spam filter, scheduler, weekly
  report), React dashboard, tests (20/20), demo script. Prepared early at
  the owner's request — stated plainly here, not backdated or hidden.
- **26 Dec 2026:** Fly.io sign-in done (owner's Google account, $1 welcome
  credit, **no payment card added**). Owner created a Sprites token himself
  and connected it securely (value never in this repo). Sprite creation then
  demanded a payment card despite the $1 credit, so it was stopped — no card
  added, nothing charged, no Sprite exists yet. A prepaid card attempt was
  rejected by Fly the same day; owner will add a non-prepaid card himself.
- **Submission deadline:** 1 January 2027, midnight PST (official Hack-mas
  page rechecked 26 Dec; an earlier 4 Jan reading was corrected). Prizes on
  that page: Grand $2,500 / Second $1,500 / Ugliest Sweater $1,000.
  Submission needs public repo + demo video + `#FlyioHackmas`.

## What runs where (target architecture)
- **Sprite** (Fly hardware-isolated persistent Linux VM, default 8 CPU /
  8 GB RAM / 100 GB disk): this repo — Node backend (`src/`, zero
  dependencies) + built React dashboard (`frontend/`).
- **Google connector** (Sprites connector gateway): Gmail + Calendar.
  The connector holds the Google credentials outside the Sprite; the
  agent calls through Fly's gateway. No Google key/token ever enters
  the Sprite, this repo, or the frontend bundle.
- **Model:** free tier first (Gemini BYOK connector if used); key via
  connector gateway / server-side env only. Stop and ask owner before
  any paid usage.

## Google connector setup (owner steps, not done yet)
1. Owner creates Sprite `clientdesk` via CLI with his own token
   (`fly sprites create -o micle clientdesk`). If Fly demands a payment
   card at any point: stop, do not add one without owner's decision.
2. Owner creates a Google OAuth client in Google Cloud console with
   redirect URI `https://api.sprites.dev/v1/oauth/google_workspace/callback`
   and connects the "Google Workspace" connector in Fly, restricted to
   this one Sprite. Narrow scopes / a clean test Google account
   preferred, because an allowed Sprite can act on approved items.
3. Wire `src/connectors.ts` `SpritesGoogleConnector` stub to the gateway
   endpoints (list/read inbox, send on approve only, create calendar
   follow-up). Until then it throws by design — no silent fake sends.
4. Hello-agent test with a sample inquiry to a test inbox: qualify →
   draft → owner approves → email + calendar event. No real client mail
   in demo.

## Approval gate (non-negotiable)
- `processInquiry` never sends. Only `approveQuote` / `approveReminder`
  send, after explicit owner action in the dashboard.
- Settings cannot disable the gate (`approvalGate` always true, tested).
- Prices come only from `data/price-list.json`; unknown service = one
  clarifying question, never an invented quote.

## Remaining before submission
- [x] Owner created Fly Sprites token + connected it securely (26 Dec)
- [ ] Owner adds non-prepaid card himself, then Sprite creation (card demand = stop/report)
- [ ] Owner connects Google Workspace connector (OAuth client above)
- [ ] Wire SpritesGoogleConnector stub to gateway + live hello test
- [ ] Push this repo structure to the public GitHub repo (owner session)
- [ ] Record 60s demo video (`docs/DEMO-SCRIPT.md`), owner approves
- [ ] Submit with `#FlyioHackmas` before 1 Jan 2027 midnight PST
