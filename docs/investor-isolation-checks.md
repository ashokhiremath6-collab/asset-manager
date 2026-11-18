# Test restricted investor access before sharing

These are two complementary checks, not a certificate that every database
table and every legacy route in the entire app is isolated.

## What to do, in order

1. Publish this change so the access-check button is available in the live app.
2. Create a **separate test account** on the published app's sign-in screen.
   Use credentials you control. Do not use your administrator account, and do
   not add the test account as a workspace member.
3. In your administrator browser, open **Sharing & Access → Restricted
   investor links**.
4. Choose the exact investment owner (for this case, **Supriya Sahil Vora**),
   use a display name such as **Investor access test**, and click **Create
   draft link**.
5. Click **Preview as investor**. Compare the displayed holdings and values
   with that exact owner's register. This manual comparison is necessary:
   automated request tests cannot establish whether an asset was assigned to
   the correct person in the first place.
6. Back in Sharing & Access, enter the test account's exact username, click
   **Enable recipient**, confirm, and copy the restricted link.
7. Open a **separate private/incognito browser window**. Sign in as the test
   account and open the restricted link. Do not use the owner preview.
8. Click **Run access checks** on the investor page.
   - **Passed**: that specific request behaved as expected.
   - **Failed**: do not share the real recipient's link until investigated.
     A network error, missing endpoint or server error is not a pass.
   - **Not tested**: a manual/separate test remains; it is not a failure or a
     guarantee. Follow the instructions shown.
9. Confirm the investor page contains only the intended owner's assets and
   no family-wide totals. Try opening Dashboard, Sharing & Access and a known
   different investor's link with this test login. Other investors' data must
   not appear. A direct application page might redirect to the investor page;
   the underlying broad-data requests must still be denied.
10. Open the same link while signed out and then using a **different,
    non-administrator account**. Signed-out access must require sign-in;
    the other account must not receive the portfolio. An authorised owner or
    administrator preview is deliberately allowed and is not this test.
11. Leave the restricted test account signed in. In the administrator browser,
    choose **⋯ → Revoke access** for its link. Refresh the investor browser.
    Holdings must disappear and access must be denied, without requiring a
    new sign-in. The portal also checks again periodically.
12. Keep the test account revoked. Create a **new restricted link**, choose
    the same exact investment owner, and bind it to the real recipient's
    username. A link already bound to the test account cannot be reassigned.
13. Send the real recipient the new link. Do not give ordinary workspace
    membership. Access is read-only; the link alone is not a password.

## What the live button does

It uses the recipient's actual browser session. It checks restricted-account
status, the assigned non-preview view, private/no-store response headers,
explicit denial of broad data/access/document/export requests, ignored forged
owner/workspace parameters, and sign-in requirements without credentials.
It never sends a financial write, creates a user, changes permissions or saves
a test transaction. Results stay in that browser page.

Document/export probes use synthetic IDs and require an explicit 403 from the
restricted-account boundary; a 404 or an error is not counted as isolation.
These probes do not individually certify every stored document.

If values changed during the two scope-comparison reads, rerun that check.
Do not interpret a changed response automatically as a leak or as a pass.

## Automated developer verification

In the **development workspace Shell**, run:

```sh
npm run verify:investor-isolation
```

This runs unit checks plus a database-backed HTTP integration suite. The suite
creates two synthetic workspaces, three synthetic owners, synthetic holdings,
grants and accounts. It uses real Passport login sessions and the production
investor routes, portfolio reader and tenant-context functions in a dedicated
loopback-only test server. It tests known cross-owner/cross-workspace links,
forged identifiers, read/write denial, grant management, loss of access after
revocation, logout, and exclusion of raw evidence. All fixture rows are removed
in `finally`; cleanup is checked.

Run it only in development. It requires the development test database role
that can insert and clean up synthetic fixtures; do not weaken production
policies to make tests pass. A terminated process cannot execute its cleanup:
report any interruption rather than rerunning destructive cleanup against real
records. No schema migration is performed.

The integration suite covers the restricted investor route family and its
catch-all API boundary, not every application route, full browser cache
behaviour, or forced-RLS enforcement on every table. Browser layout tests use
mocked responses and are explicitly not database isolation evidence:

```sh
npx playwright test e2e/investor-access-checks.spec.ts --workers=1
```
