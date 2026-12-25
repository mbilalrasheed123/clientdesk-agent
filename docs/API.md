# ClientDesk API

Base: `http://localhost:8787` · JSON · CORS open (local dashboard dev) · Errors: `{error}` with 400 validation, 404 not found, 409 conflict (already sent/rejected), 500 other.

| Method | Path | Body / Notes | Returns |
|---|---|---|---|
| GET | /health | — | `{ok,service}` |
| GET | /api/stats | — | leads, hot/warm/cold, quotesByStatus, pendingFollowups, unreadAlerts |
| GET | /api/leads | newest first | Lead[] |
| GET | /api/leads/:id | — | Lead + quotes[] |
| POST | /api/inquiries | `{fromName,fromEmail,subject,body,threadId?}` valid email required | 201 `{lead,quote,clarifyDraft,alert}` — never sends |
| POST | /api/watch | poll connector | PipelineResult[] new threads only |
| POST | /api/quotes/:id/approve | **only send path** | `{quote,followupTitle}`; 409 if already sent/rejected |
| POST | /api/quotes/:id/reject | — | Quote |
| POST | /api/quotes/:id/edit | `{draftText}` | Quote (back to draft) |
| GET | /api/followups?due=1 | due=1 → only due | Followup[] |
| POST | /api/followups/:id/done | — | `{ok}` |
| POST | /api/scheduler/run | create due alerts once | `{due,alertsCreated}` |
| GET | /api/alerts | — | Alert[] |
| POST | /api/alerts/:id/read | — | `{ok}` |
| GET | /api/prices | — | price list + terms |
| GET/PATCH | /api/settings | `{followupDays 1-30, ownerName, hotAlert}`; approvalGate always true | Settings |

Lead: id,name,email,project,serviceKey,budget,timeline,city,language,score,status,threadId,summary,createdAt,updatedAt
Quote: id,leadId,amount,currency,serviceKey,draftText,status(draft/approved/sent/rejected)
