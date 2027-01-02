# ClientDesk Demo Script (60 seconds)

1. **Hook (0-5s):** "Client email aata hai, main busy hota hoon. ClientDesk parhta hai — lekin bhejta sirf meri ijazat se."
2. **Inquiry (5-15s):** Show sample restaurant inquiry. `POST /api/inquiries` / dashboard refresh.
3. **Qualify (15-30s):** Gemini (Sprites connector) qualifies live: restaurant website, budget, timeline, city, score HOT, hot alert. Response `ai.used=true` + model name is the proof.
4. **Approval gate (30-45s):** Quote draft open — exact KB price, Roman Urdu draft. Point out: "Abhi tak kuch send nahi hua."
5. **Approve (45-55s):** Click Approve → email sent, calendar follow-up created (2 days), lead status sent.
6. **Close (55-60s):** "Agent kaam karta hai, faisla mera. ClientDesk, Fly Sprite par, Gemini Sprites connector ke saath — key Sprite ko chhooti bhi nahi."

Backup: `npm run demo` terminal output if dashboard/connector fails. Never demo with real client email.
