# ClientDesk manual Gmail setup (Ho ke liye)

Hack-mas ki shart sirf ek Sprites connector hai, wo **Gemini connector** se
puri hai. Gmail yahan manual Gmail API se jodta hai, taake ClientDesk asal
inquiries parhe aur sirf Ho ke approve karne par quote bheje.

## Ho se kya chahiye (secret chat mein kabhi nahi)

Ho khud ye teen values banayega aur khud Sprite/host secrets mein paste
karega. Muse ko values chat mein nahi bhejni:

- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`

Saath mein faisla: konsi Gmail inbox parhni hai
(micleofficials@gmail.com ya koi aur), aur `OWNER_EMAIL` wahi email.

## Ho ke steps (ek dafa, ~10 minute)

1. console.cloud.google.com par naya project `ClientDesk` banao.
2. APIs & Services -> Library -> **Gmail API** enable karo.
3. OAuth consent screen: External, app name `ClientDesk`, apni email
   test user mein add karo.
   - Note: Testing mode mein refresh token **7 din** mein expire hota hai.
   - Lambay token ke liye consent screen ko **Production** par publish karo.
     Unverified app warning aayegi, apne use ke liye "Advanced -> Continue"
     theek hai.
4. Credentials -> Create credentials -> OAuth client ID -> Web application.
   Authorized redirect URI add karo:
   `https://developers.google.com/oauthplayground`
5. developers.google.com/oauthplayground kholo. Gear icon ->
   "Use your own OAuth credentials" tick karke Client ID + Secret dalo.
6. Step 1 mein ye scopes authorize karo (apni Gmail se sign in):
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/gmail.send`
7. Step 2 "Exchange authorization code for tokens" -> **Refresh token** copy karo.
8. Sprite/host secrets mein khud paste karo:
   `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`,
   `OWNER_EMAIL`, aur `CONNECTOR_MODE=gmail`.
9. Service restart. Muse phir verify karega: `/health`, settings mein
   connectorMode gmail, `POST /api/watch` se asal inbox scan, ek test
   inquiry par Gemini qualify + quote draft, approval gate par ruka hua.
   Bhejna sirf Ho approve kare to.

## Safety

- Scopes sirf read + send hain. Delete/modify nahi.
- Quote/reminder Ho ke approve kiye baghair kabhi send nahi hota.
- Token expire/revoke ho to error saaf aayega, Ho dobara authorize karega.
- Calendar abhi mock hai (follow-up record banta hai, Google Calendar event
  nahi). Google Workspace connector khula to wo bhi jod denge.

## Gemini deploy approval (saath wala step)

Gemini wiring local tayyar hai, Sprite par abhi purana mock code chal raha
hai. Deploy ke liye Ho ki explicit approval chahiye:

> "Haan deploy karo" — Muse apna banaya hua ClientDesk update package
> (Gemini wiring + manual Gmail code) Sprite par extract karke service
> restart karega, phir live test inquiry se verify karega ke qualify/quote
> asal Gemini connector se bana, aur GitHub repo sync karega.

Deadline: 2 Jan 2027, 12:59 PM PKT. Submit/share post Ho approval ke baad hi.
