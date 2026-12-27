# ClientDesk Agent

Gmail inquiry → qualify → quote **draft** → owner approval → email + calendar follow-up + hot lead alert.
Built for Fly.io Hack-mas. Honest timeline: design + backend + React dashboard were prepared on 25 Dec 2026 (before the event window) at the owner's request; the Fly Sprite + Google connector wiring happens during Hack-mas (26 Dec 2026 onwards, submissions close 1 Jan 2027 midnight PST). Nothing here claims the Sprite exists yet — see `docs/HACKMAS.md` for the exact status. Agent kaam karta hai, lekin bhejta sirf ijazat se hai.

## Run
```bash
npm test        # tests, zero dependencies (Node >=22 built-ins only)
npm run demo    # sample inquiries through the pipeline
npm start       # API on http://localhost:8787 (mock connector)
cd frontend && npm install && npm run dev   # React dashboard http://localhost:5173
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
- `src/scheduler.ts` — due follow-up alerts (once each) + no-reply reminder drafts, runs every minute
- `src/alerts.ts` — hot-lead email alert to owner (mock connector; settings toggle + ownerEmail)
- `src/kb.ts` — knowledge base search; relevant KB snippet added to quote/clarify drafts (seeded, CRUD)
- `src/templates.ts` — reply templates Roman Urdu/English (clarify/quote/followup seeded, CRUD, {{placeholders}})
- `src/spam.ts` — spam filter (weighted rules; spam stored, no quote/alert; settings toggle)
- `src/report.ts` — weekly report (leads, conversion, pipeline value, spam, returning clients)
- `frontend/` — React + Vite dashboard (`frontend/src/App.jsx` shell, `frontend/src/pages/` Dashboard/Leads/LeadDetail/Settings/Features+Login, mobile hamburger drawer, sample-data fallback with honest offline badge)
- Docs: `docs/API.md`, `docs/DEMO-SCRIPT.md`, `docs/HACKMAS.md` (Sprite + Google connector plan/status)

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
| GET/PATCH | /api/settings | followupDays/ownerName/hotAlert/emailAlerts/ownerEmail/spamFilter/noReplyReminder; approval gate always on |
| POST | /api/scheduler/run | due follow-up alerts + no-reply reminder drafts |
| GET/POST | /api/kb | knowledge base list / create {title,content,tags} |
| GET/PATCH/DELETE | /api/kb/:id | KB entry CRUD |
| GET | /api/kb/search?q= | KB keyword search |
| GET/POST | /api/templates | reply templates list / create {name,language,category,body} |
| GET/PATCH/DELETE | /api/templates/:id | template CRUD |
| POST | /api/templates/:id/render | {leadId?,vars?} rendered text |
| GET | /api/leads/:id/history | lead memory by email: leads/quotes/events |
| GET | /api/history?email= | same, by email |
| GET | /api/reminders | no-reply reminder drafts |
| POST | /api/reminders/:id/approve | approval gate: send reminder |
| POST | /api/reminders/:id/reject | reject reminder draft |
| GET | /api/reports/weekly?days=7 | weekly report + summaryText |

Frontend: fetch `http://localhost:8787/api/...` (set base URL via env in frontend).
Lead fields: id,name,email,project,serviceKey,budget,timeline,city,language,score,status,summary.
Quote fields: id,leadId,amount,currency,serviceKey,draftText,status(draft/approved/sent/rejected).

## Safety rules
- **Approval gate is the product:** the agent qualifies and drafts; the ONLY send paths are explicit owner approve actions (quote approve, reminder approve). The gate cannot be disabled in settings.
- No email without explicit approve. No invented prices (price list only). No cold email.
- No secrets in repo (`.env` ignored, `.env.example` has names only). Real Gmail/Calendar only via the Sprites Google connector after the owner connects it himself; connector credentials stay with Fly's gateway, never in the Sprite, repo, or frontend.
