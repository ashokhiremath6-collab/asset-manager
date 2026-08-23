---
name: Dev auth session cookie
description: Why authenticated checks against the dev server must use the https dev domain
---
- The express-session cookie is secure-only, so any authenticated check (curl with a cookie jar, Playwright login) must target `https://$REPLIT_DEV_DOMAIN`. Against `http://127.0.0.1:5000`, `/api/login` returns 200 but the browser drops the cookie and every following request is 401.
- **Why:** debugging "login succeeds but session doesn't stick" wasted several attempts before spotting the secure-cookie flag; the failure is silent (no error, just an unauthenticated next request).
- **How to apply:** seed a throwaway user+tenant (registration alone gets no tenant membership — invite-only model), log in over the https domain, and clean up all seeded rows afterwards. `page.goto(..., { waitUntil: "networkidle" })` also never fires on this app (persistent polling) — use `domcontentloaded` + explicit selectors.
