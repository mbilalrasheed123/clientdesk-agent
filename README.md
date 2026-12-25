# ClientDesk Agent

Gmail inquiry → qualify → quote **draft** → owner approval → email + calendar follow-up + hot lead alert.
Built for Fly.io Hack-mas (26 Dec 2026 – 1 Jan 2027). Agent kaam karta hai, lekin bhejta sirf ijazat se hai.

## Run
```bash
npm test        # tests, zero dependencies (Node >=22 built-ins only)
npm run demo    # sample inquiries through the pipeline
npm start       # API on http://localhost:8787 (mock connector)
```

## Architecture
- `src/qualifier.ts` — project/budget/timeline/city extraction, hot/warm/cold, one clarifying question
- `src/quote.ts` + `data/price-list.json` — quote draft, price only from list, never invented
- `src/pipeline.ts` — processInquiry (never sends), approveQuote (ONLY send path), reject/edit, watcher
- `src/connectors.ts` — Mail/Calendar interfaces; Mock for demo, Sprites Google stub for Day 1
  (key stays with Fly connector gateway, never enters Sprite/repo/frontend)
- `src/store.ts` — SQLite (node:sqlite): leads, quotes, followups, alerts, settings
- `src/language.ts` — Roman Urdu / English lock
- `src/api.ts` — dashboard API (CORS open for local frontend dev), validation + 400/404/409 errors
- `src/settings.ts` — persisted settings (followupDays, ownerName, hotAlert); approvalGate always true
- `src/scheduler.ts` — due follow-up alerts (once each), runs every minute in server
- Docs: `docs/API.md`, `docs/DEMO-SCRIPT.md`

## Dashboard API
| Method | Path | Purpose |
|---|---|---|
| GET | /health | health |
| GET | /api/stats | counts: leads, hot/warm/cold, quotes by status, followups, alerts |
| GET | /api/leads | lead list (newest first) |
| GET | /api/leads/:id | lead detail + quotes |
| POST | /api/inquiries | inject inquiry {fromName,fromEmail,subject,body,threadId?} → qualify+draft |
| POST | /api/watch | poll connector inbox, process new threads |
| POST | /api/quotes/:id/approve | approval gate: send email + calendar follow-up |
| POST | /api/quotes/:id/reject | reject draft |
| POST | /api/quotes/:id/edit | {draftText} edit draft |
| GET | /api/followups | follow-up list |
| POST | /api/followups/:id/done | mark done |
| GET | /api/alerts | hot lead alerts |
| POST | /api/alerts/:id/read | mark read |
| GET | /api/prices | price list + terms |
| GET/PATCH | /api/settings | followupDays/ownerName/hotAlert; approval gate always on |
| POST | /api/scheduler/run | due follow-up alerts |

Frontend: fetch `http://localhost:8787/api/...` (set base URL via env in frontend).
Lead fields: id,name,email,project,serviceKey,budget,timeline,city,language,score,status,summary.
Quote fields: id,leadId,amount,currency,serviceKey,draftText,status(draft/approved/sent/rejected).

## Safety rules
- No email without explicit approve. No invented prices. No cold email.
- No secrets in repo. Real Gmail/Calendar only via Sprites connector after owner connects.
