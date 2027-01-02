# ClientDesk API

Base: `http://localhost:8787` · JSON · CORS open (local dashboard dev) · Errors: `{error}` with 400 validation, 404 not found, 409 conflict (already sent/rejected), 500 other.

| Method | Path | Body / Notes | Returns |
|---|---|---|---|
| GET | /health | — | `{ok,service}` |
| GET | /api/stats | — | leads, hot/warm/cold, quotesByStatus, pendingFollowups, unreadAlerts |
| GET | /api/leads | newest first | Lead[] |
| GET | /api/leads/:id | — | Lead + quotes[] |
| POST | /api/inquiries | `{fromName,fromEmail,subject,body,threadId?}` valid email required | 201 `{lead,quote,clarifyDraft,alert,spam,returningClient,kbUsed,emailAlertSent}` — client email never sends; hot lead may email owner alert |
| POST | /api/watch | poll connector | PipelineResult[] new threads only |
| POST | /api/quotes/:id/approve | **only send path** | `{quote,followupTitle}`; 409 if already sent/rejected |
| POST | /api/quotes/:id/reject | — | Quote |
| POST | /api/quotes/:id/edit | `{draftText}` | Quote (back to draft) |
| GET | /api/followups?due=1 | due=1 → only due | Followup[] |
| POST | /api/followups/:id/done | — | `{ok}` |
| POST | /api/scheduler/run | create due alerts + no-reply reminder drafts once | `{due,alertsCreated}` |
| GET | /api/alerts | — | Alert[] |
| POST | /api/alerts/:id/read | — | `{ok}` |
| GET | /api/prices | — | price list + terms |
| GET/PATCH | /api/settings | `{followupDays 1-30, ownerName, hotAlert, emailAlerts, ownerEmail, spamFilter, noReplyReminder}`; approvalGate always true | Settings |
| GET/POST | /api/kb | `{title,content,tags?}` | KbEntry[] / 201 KbEntry |
| GET/PATCH/DELETE | /api/kb/:id | partial patch | KbEntry / `{ok}` |
| GET | /api/kb/search?q= | keyword search | KbEntry[] best first |
| GET/POST | /api/templates | `{name,language:roman-urdu\|english,category,body}` | Template[] / 201 |
| GET/PATCH/DELETE | /api/templates/:id | partial patch | Template / `{ok}` |
| POST | /api/templates/:id/render | `{leadId?,vars?}` | `{templateId,text}` |
| GET | /api/leads/:id/history | memory by lead email | `{email,returningClient,leads,quotes,followups,alerts,events}` |
| GET | /api/history?email= | valid email required | same |
| GET | /api/reminders | no-reply reminder drafts | ReminderDraft[] |
| POST | /api/reminders/:id/approve | **send path for reminders** | ReminderDraft sent; 409 if already sent |
| POST | /api/reminders/:id/reject | — | ReminderDraft rejected |
| GET | /api/reports/weekly?days=7 | days 1-90, optional now=ISO | metrics + summaryText |

Lead: id,name,email,project,serviceKey,budget,timeline,city,language,score,status,threadId,summary,createdAt,updatedAt
Quote: id,leadId,amount,currency,serviceKey,draftText,status(draft/approved/sent/rejected)

KbEntry: id,title,content,tags,createdAt,updatedAt (seeded services/prices/process; reply drafts use relevant KB)
Template: id,name,language,category(clarify/quote/followup/...),body with {{name}} {{project}} {{amount}} {{terms}} {{question}} placeholders
ReminderDraft: id,leadId,followupId,body,status(draft/sent/rejected) — created when quote sent + followup due (default 2 days) + no client reply
Spam: inquiry stored with status spam, score/reasons returned, no quote/clarify/alert
