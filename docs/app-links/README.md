# Android App Links for /reset-password (NOT ACTIVE — template only)

The password-reset email links to `https://sendmeafrica.com/reset-password#token=...`.
Today that link **always opens in the browser** (`public/reset-password.html`), which
works with or without either app installed. That browser page is the primary path.

Android App Links would additionally let an *installed* SendMe Customer app open the
link directly. This is optional and is **not** configured. It needs all of:

1. **The real Play App Signing SHA-256 fingerprint** (Play Console → Test and release →
   App integrity → App signing key certificate). Only the owner has it. Never guess it;
   a wrong fingerprint just makes verification fail silently.
2. Copy `assetlinks.template.json` to `public/.well-known/assetlinks.json`, replace the
   placeholder, and confirm it is served as `application/json` with no redirect from
   **both** `https://sendmeafrica.com` and `https://www.sendmeafrica.com` (Android
   verifies each host in the intent filter; the apex currently 308-redirects to www,
   which fails verification for the apex host). `vercel.json`'s catch-all rewrite does
   not affect real files, but verify with
   `curl -sI https://www.sendmeafrica.com/.well-known/assetlinks.json`.
3. A **new Android build** of sendme-customer with, in `app.json` → `expo.android`:

   ```json
   "intentFilters": [
     {
       "action": "VIEW",
       "autoVerify": true,
       "data": [
         { "scheme": "https", "host": "www.sendmeafrica.com", "pathPrefix": "/reset-password" }
       ],
       "category": ["BROWSABLE", "DEFAULT"]
     }
   ]
   ```

   The customer app's `src/utils/passwordReset.ts` must read the token from the URL
   fragment (`#token=`) as well as the query; see the sendme-customer PR that adds this.

Do **not** add the runner package here unless sendme-runner gains an in-app reset
screen: with no handler, a verified link would open the Runner app and do nothing.
Runner accounts use the browser page.
