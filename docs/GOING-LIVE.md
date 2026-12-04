# Going live: hosting ShotLab and public Google sign-in

A handoff for whoever does the console and account work (Grok), alongside the code work (Claude). Public-safe: no
secrets, billing details or personal emails belong in this file or anywhere in the repo.

**Today:** the site runs locally (`localhost:5180`). Google sign-in works only for named test users, because the Google
app is in **Testing** and asks for the **full Drive** scope (restricted). To let anyone sign in, the site needs a public
https home on a domain we own, and Google has to verify the app.

## Two decisions first (Terra)

1. **Where the site lives.** Decided: **`terraseraph.net`**, as the subdomain `shotlab.terraseraph.net`, served by
   GitHub Pages (free, https). Google verification needs a domain whose ownership we can prove; a custom domain is
   the cleanest. (`terraseraph.github.io` also works but ties the brand to a GitHub username.)
2. **How much of Drive the public app may touch.** Decided: **`drive.file` + Google Picker.**

   | | `drive.file` + Picker (recommended) | full `drive` (today) |
   |---|---|---|
   | What users do | pick a Drive folder or photos in Google's own picker; ShotLab sees those and what it creates | browse all of Drive inside ShotLab |
   | Google's category | non-sensitive | **restricted** |
   | To go public | brand verification (days) | restricted-scope verification, a demo video, and likely a yearly paid third-party security assessment |

   Full Drive can stay available to test users. Going public with full Drive is possible but slow and costly.

Both are decided; the steps below follow from them.

## Grok: accounts and consoles

### A. GitHub Pages (with Claude's workflow in place)
1. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Custom domain:** `shotlab.terraseraph.net` (or the chosen one); turn on **Enforce HTTPS** once the
   certificate is issued.
3. **DNS** at the registrar for the domain: `CNAME  shotlab  →  terraseraph.github.io`.
4. **Settings → Secrets and variables → Actions → Variables** (variables, not secrets: these values are public by
   design and end up in the page):
   - `VITE_GOOGLE_CLIENT_ID` = the ShotLab Web client ID
   - `VITE_GOOGLE_API_KEY` = the Picker API key (step C3)
   - `VITE_GOOGLE_APP_ID` = the Google Cloud **project number** (Picker needs it)
   Never add the client secret anywhere; the site doesn't use it.

### B. Prove domain ownership
1. In **Google Search Console**, add the domain property `terraseraph.net` and verify it with the DNS TXT
   record it gives. Use the same Google account that owns the Cloud project.
2. This is what lets the domain be an **Authorised domain** on the consent screen.

### C. Google Cloud project "ShotLab"
1. **APIs & Services → Library:** enable **Google Drive API** (if not already) and **Google Picker API**. Nothing
   billable.
2. **Credentials → the "ShotLab Web" OAuth client → Authorised JavaScript origins:** add
   `https://shotlab.terraseraph.net` and keep `http://localhost:5180` and `5181` for development. Redirect URIs
   aren't used (popup sign-in).
3. **Credentials → Create API key** for the Picker. Restrict it to the **Google Picker API**, and to **HTTP referrers**
   `https://shotlab.terraseraph.net/*` and `http://localhost:5180/*`.
4. **Google Auth Platform → Branding:**
   - App name **ShotLab**, a 120×120 logo, a support email (a shared/support address rather than a personal one)
   - **App home page:** `https://shotlab.terraseraph.net/`
   - **Privacy policy:** `https://shotlab.terraseraph.net/privacy.html`
   - **Terms of service:** `https://shotlab.terraseraph.net/terms.html`
   - **Authorised domains:** `terraseraph.net`
   - Developer contact email
5. **Google Auth Platform → Data access:** scopes `https://www.googleapis.com/auth/drive.file` (non-sensitive). Remove
   the full `.../auth/drive` scope from the published configuration once the Picker build is live (test users can
   keep using a full-Drive build locally).
6. **Audience:** when everything above is live and correct, **Publish app** (Testing → In production).
7. **Verification Center:** submit for **brand verification**. Google checks that the home page and privacy policy are
   reachable on the verified domain, the app name and logo match what users see, and the policy explains Google data
   use. Expect a few days; replies come to the developer contact email.

### D. Don't
- Don't create a second OAuth client or reuse ShotDrop's project.
- Don't commit or paste the client secret (`.env.google-oauth.web.json` stays local and ignored).
- Don't publish the app or submit verification before the home page, privacy policy and terms are live.

## Claude: the repo (done, 2 December 2026)

Everything below is in the repo. Settled with Terra (2 December 2026): MIT licence (`LICENSE`; changed to Apache 2.0 with a `NOTICE` file on 4 December 2026), contact stays GitHub
issues (no support email), Credits page and third-party notices added. The privacy policy and terms now cover
Dropbox, ShotDrop live, the offline copy and the AI Denoise cache; Terra still to read the final wording.

1. **Deploy workflow** `.github/workflows/pages.yml`: typecheck, build `apps/web` with the repo variables above, deploy
   to Pages; `CNAME` for the custom domain.
2. **Home page fit for review:** what ShotLab is, that photos are processed on the device, and links to Privacy and
   Terms in a footer, visible without signing in.
3. **`privacy.html` and `terms.html`** (drafts for Terra to check): which Google data is accessed (Drive files the user
   picks or that ShotLab creates: originals read, `_edits/` sidecars and `Edited/` copies written), that it's
   processed in the browser and never sent to our servers, kept only in the browser (sign-in token until it expires,
   recents), how to revoke access, contact; and Google's required statement: *ShotLab's use and transfer of
   information received from Google APIs will adhere to the
   [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
   including the Limited Use requirements.*
4. **`drive.file` + Picker:** "Google Drive" opens Google's picker (pick a folder or photos); ShotLab browses within
   what was picked and saves `_edits/` and `Edited/` there. Full-Drive mode kept behind a setting for test users.
   (Check during the build how much access picking a folder grants under `drive.file`.)
5. Update `docs/SOURCES.md` and the roadmap.

## Order
1. ~~Terra: confirm the domain and the `drive.file` route.~~ Done.
2. ~~Claude: workflow, pages, Picker build.~~ Done.
3. Grok: A (Pages, DNS, variables) → site live at the domain.
4. Grok: B and C (domain proof, origins, API key, branding, scopes).
5. Test sign-in on the live site with a test user.
6. Grok: publish and submit brand verification.
