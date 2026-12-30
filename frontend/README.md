# ClientDesk Frontend (React + Vite)

Multi-page dashboard for ClientDesk — email lead qualification + quote
approval for Digitable. Built 2026-12-25 per Ho's update: separate pages,
React (not single HTML), deep petrol + teal + amber theme, no purple gradient.

## Pages
1. **Dashboard** (`#/`) — stats widgets (leads trend sparkline, hot/warm/cold
   donut, quote funnel, pipeline value + next action), hot leads, alerts,
   follow-ups.
2. **Leads / Inbox** (`#/leads`) — full-page table: hot/warm/cold score,
   service, budget, timing, city; temperature filters + search.
3. **Lead detail + quote approval** (`#/leads/:id`) — qualification summary,
   email thread, quote preview, and the Approve / Edit / Reject gate.
   Nothing sends to the client without approval.
4. **Settings / Prices** (`#/settings`) — price list, approval rules
   (auto-send off by default), follow-ups, hot lead alerts.

## Mobile (v0.3.0, Ho 2026-12-25 14:37)
Fully responsive. At <=860px a sticky top bar with a 48px hamburger button
appears; tapping it slides the sidebar in as a drawer over a backdrop.
The drawer closes on backdrop tap, the X button, any nav tap, route change,
or Escape, and page scroll locks while it is open. At <=640px (phone
360-430px) widgets/panels stack in one column, the leads and price tables
become stacked labelled cards (no horizontal scroll), the search box and
filter chips go full-width, and tap targets are 44px+ (nav 52px, buttons
52px, chips 46px). Inputs use 16px text so phones do not auto-zoom.

Hash routing is used so the built preview works from any static host
without server rewrites.

## Run
```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # static build in dist/
```

## Backend connection
Backend: `http://localhost:8787` (contract in `docs/API.md`).
- In dev, Vite proxies `/api/*` to `http://localhost:8787` (see
  `vite.config.js`), so no CORS setup is needed.
- For a built preview calling the backend directly, build with
  `VITE_API_BASE=http://localhost:8787 npm run build`.
- If the backend is offline, pages fall back to sample data and show a
  "Backend offline — sample data" badge. Approve/Reject/Edit never claim
  success unless the backend confirms; offline they say plainly that
  nothing was sent/saved.

## Structure
- `src/App.jsx` — shell, sidebar nav, hash routing
- `src/pages/` — DashboardPage, LeadsPage, LeadDetailPage, SettingsPage
- `src/components/ui.jsx` — pills, sparkline, donut, funnel, live badge
- `src/api.js` — backend client (all endpoints in one place)
- `src/data.js` — sample fallback data
- `src/styles.css` — theme

## 7 features + login (v0.4.0, Ho 2026-12-25 14:48)
Email alerts setting (Settings), Knowledge Base page (add/edit/delete),
reply templates Roman Urdu/English (add/edit/delete/copy), lead
history/memory timeline in lead detail, Follow-ups reminders page
(mark done / snooze), Spam folder filter in Leads (restore to inbox),
Weekly Report page (leads/quotes/approved), and a Login page
(`#/login`, email+password show/hide, remember me, forgot-password view,
no social login). All mobile responsive with hamburger drawer; backend
endpoints in docs/API.md, honest offline notices, sample-data fallback.
