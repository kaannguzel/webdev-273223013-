# Readiness report for University Lab Booking

Local and production evidence collected on 2026-12-22. The report identifies the owner’s manual checks and the checks still to be completed.

## 1. Live URL and how to verify it

The application is live at [University Lab Booking](https://university-lab-booking.onrender.com). An independent HTTPS request returned `200` and `{"status":"ok","database":"connected"}` from `/health`. The public home route reached the sign-in page, titled **Sign In - University Lab Booking**, with the Google sign-in button visible. A signed-out request to `/workstations` returned `302` to `/login`. The owner separately reported a successful Google sign-in on production using their own account and reported that the workstation list was empty.

The final Docker smoke test ran as UID 1000 and returned HTTP 200 on custom port 10017 with in-memory SQLite. It also checked the Google entry, both OAuth migration files, and password sign-in followed by session revocation.

Local tests passed 61/61, with 100% service lines, branches and functions and 90.59% overall server-source line coverage. The Node runner reports the server-side modules loaded by the tests. Chromium covered browser behavior separately. Exercise 3 passed 18/18. The live Exercise 4 checker passed 34/34. The initial Exercise 4 GitHub Actions run succeeded in all four jobs. [CI run](https://github.com/kaannguzel/webdev-273223013-/actions/runs/51120267231).

### Empty workstation list and demo inventory

Production PostgreSQL runs the schema migrations and leaves lab and workstation creation to an operator or staff member. The local SQLite fixture supplies the demo rows. On the workstation page, availability also removes any workstation that has an overlapping booking in the selected day's 09:00–17:00 UTC filter window. The healthy production response proves connectivity. Production inventory counts would distinguish a database with no inventory from inventory hidden by the availability filter.

Before seeding, an authorized operator can check the selected Neon production database in the SQL Editor with this read-only query.

```sql
SELECT (SELECT COUNT(*) FROM labs) AS labs,
       (SELECT COUNT(*) FROM workstations) AS workstations;
```

[The opt-in PostgreSQL seed](seeds/production-demo.sql) creates **Exercise 4 Demo Lab** and fills missing entries for **Demo Workstation 1** and **Demo Workstation 2**. It uses a transaction and a brief write lock to prevent duplicate seed inserts. It preserves existing rows and handles a partially seeded lab. It runs only when an authorized operator explicitly executes it, outside application startup and migrations. The isolated PostgreSQL suite passed 7/7. Its seed test ran the exact script twice on session-local fixture tables and verified that it added only the missing workstation. Production execution is pending approval.

### Live booking, logout and redeploy check

1. After the seed is applied, sign in with the authorized Google account and filter to tomorrow. Confirm the demo workstations appear. Book one for a short future interval and record the workstation and time shown in **My bookings**.
2. Select **Sign out**. Open `/workstations` directly and confirm it returns to sign-in. Sign in again and check that the same booking appears.
3. In Render, redeploy the latest green commit and wait for `/health` to return 200. Record the deployment revision and confirm the same booking still appears in **My bookings** after signing in. The account owner can cancel the demonstration booking after recording the result.

The owner’s live booking, logout and persistence observations are pending. The local Chromium run verified booking and logout. The production persistence check still requires a redeploy with a known booking.

### Render, Neon and Google dashboard setup

1. **Neon.** Create or select the production project and database. Use the connection string for a role allowed to create the startup schema and install `btree_gist`. Reserve a separate database or branch for tests. The production migrations create schema without inserting demo users, labs or workstations. [Neon connection settings](https://neon.com/docs/connect/connect-securely).
2. **Render web service.** After the reviewed changes are pushed, use **New → Web Service** and connect the GitHub repository. Select branch **main**, runtime **Docker**, region **Frankfurt** and instance **Free** if available. Use the repository root and `./Dockerfile`. Leave **Docker Command** blank. Set **Health Check Path** to `/health`. Keep **Auto-Deploy** set to **After CI Checks Pass**. Neon provides persistent storage for the service. [Render Docker settings](https://render.com/docs/docker), [health checks](https://render.com/docs/health-checks), [auto-deploy](https://render.com/docs/deploys#configuring-auto-deploys).
3. **Google Auth Platform.** Under **Branding**, enter the actual application name, support email and developer contact. Under **Audience**, choose **External** and use **Testing** for the course demonstration unless your Workspace administrator specifies an internal audience. Add the authorized demonstration accounts to **Test users**. Under **Data Access**, use the basic sign-in scopes `openid` and `email`. Under **Clients**, select **Create client → Web application**. In **Authorized redirect URIs**, enter the exact assigned Render HTTPS origin plus `/api/auth/google/callback`, with no extra slash. Leave **Authorized JavaScript origins** blank for this server-side flow. Use a separate web client for local development. [Google client configuration](https://developers.google.com/workspace/guides/create-credentials#oauth-client-id-credentials), [Google authorization policies](https://developers.google.com/identity/verification/authentication-policy-compliance).
4. **Render environment.** Enter the production Neon URL as `DATABASE_URL`. Generate `SESSION_SECRET` with `openssl rand -hex 32` and enter it directly in Render. Set `PUBLIC_BASE_URL` to the actual HTTPS origin with no path. Enter the Google client's values as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. `GEMINI_API_KEY` and `MODEL_NAME` are optional. Render assigns `PORT` and the Dockerfile sets `NODE_ENV=production`. Omit `DB_PATH`, `RUN_PG_TESTS`, `TEST_DATABASE_URL` and the MCP session variables.
5. **Verify the deployment.** Confirm a green GitHub run and the matching Render deployment revision. Check the HTTPS page and `/health`, then use an authorized Google test account to sign in and out. For linking an externally hosted Google address, provision a controlled local account, sign in with its password, and use **Link Google account**. Have the authorized operator apply the optional seed, or use an existing staff account to create inventory. Record the verified HTTPS origin in `course.json`, then run `node checks/ex4.mjs` with the live site available.

How I checked: Requested the production HTTPS home and health URLs independently. The owner verified the Google consent and callback in their own browser. The production database inventory, booking and redeploy checks are separate observations.

## 2. Environment variables

| Name | Purpose | Where the value comes from | Sensitive |
| --- | --- | --- | --- |
| `NODE_ENV` | Selects production startup rules | Dockerfile sets `production` | No |
| `PORT` | HTTP listen port | Set by Render. Container default is 10000 | No |
| `DATABASE_URL` | Required PostgreSQL connection for production | Neon Connect dialog. Enter in Render | Yes |
| `SESSION_SECRET` | Required session signing secret, at least 32 characters in production | Generate a high-entropy secret and enter directly in Render | Yes |
| `PUBLIC_BASE_URL` | Canonical HTTPS origin and base for the Google callback | Render service origin. Local OAuth can use a loopback HTTP origin | No |
| `GOOGLE_CLIENT_ID` | Server-side web OAuth client ID | Google Auth Platform → Clients | No |
| `GOOGLE_CLIENT_SECRET` | Credential used for the Google code exchange | Google Auth Platform → Clients. Enter directly in Render | Yes |
| `GEMINI_API_KEY` | Optional external suggestions | Provider dashboard. Leave unset to use a checked local option | Yes |
| `MODEL_NAME` | Optional model identifier | Service defaults to the project model alias | No |
| `HEALTH_TIMEOUT_MS` | Optional health probe deadline | Defaults to 3000 ms | No |
| `DB_PATH` | Local SQLite file or in-memory database | Local shell. Omit in Render | No |
| `RUN_PG_TESTS`, `TEST_DATABASE_URL` | Opt into PostgreSQL integration tests on a disposable DB | `npm run test:pg` enables the flag. Supply the separate database URL in an approved test environment | URL only |
| `MCP_SESSION_ID`, `SESSION_ID`, `TOKEN` | Operator-supplied session identity for the local MCP process | Test or authorized local client environment. Omit in Render | Yes |

The OAuth values are optional as a group. Password sign-in remains available without them. Startup rejects incomplete OAuth settings.

How I checked: Cross-referenced environment reads in the server, data adapter, model and MCP entry point. Production container startup with no URL returned exit code 1. Missing session configuration is also asserted in the automated suite. The PostgreSQL suite checked that the driver socket to the designated Neon test endpoint was encrypted and certificate-authorized.

## 3. What happens when things fail

| Scenario | Verified behavior and method |
| --- | --- |
| Database unavailable or slow | The local HTTP tests injected a failed or timed-out probe and asserted HTTP 503 with a short JSON response. A later healthy probe recovered after a synchronous failure. |
| Invalid request | The HTTP tests sent broken JSON and observed HTTP 400 with a readable message. The browser booking conflict returned 409 and displayed the overlap explanation. |
| Missing page | The HTTP test requested an unknown route and observed a readable 404 page. |
| Unexpected error | The local test-only route returned HTTP 500 and a generic message, with status and route metadata in server logs. The test asserted that internal details stayed out of the response. |
| Bad deploy or rollback | Owner observation pending. In Render, use the service Events page to select a previous healthy deploy and record the time until `/health` answers again. Check that the retained schema remains compatible with that revision. [Render rollbacks](https://render.com/docs/rollbacks). |

How I checked: Ran the isolated HTTP tests and the local Chromium workflow. Render rollback timing and behavior remain to be measured.

## 4. Four states of one screen

The workstation dashboard initially explains that the student's booking list is empty. Pressing Book workstation sets a pending message. A successful response adds the booking row and confirms the action. An overlap leaves the existing row in place and shows a readable error.

How I checked: Signed into the local fixture account, held the booking request in Chromium for the pending screenshot, continued the request and resubmitted the same interval for the conflict. See the [four captured states](docs/UI.md#booking-workflow). The final run also exercised keyboard-only date entry, booking, cancellation and logout. Across the measured student and staff actions, status text appeared in 0.1–18.7 ms.

## 5. Request waterfall

One uncached, signed-in loopback load of `/workstations` observed three application requests. The document response finished at 36.4 ms. The stylesheet and deferred script began at about 62 ms and finished at about 88 ms. Navigation load completed at 112.8 ms. Availability and bookings arrived in the document. Booking and suggestion requests ran later in response to user actions.

How I checked: Disabled cache in Chromium, captured network responses and read Navigation Timing and Resource Timing. The owner should repeat this on Render with the Network tab and record cold and warm timings from their own connection.

## 6. Security basics checked

- Standard tests and coverage explicitly disable PostgreSQL opt-in and use test mode. The PostgreSQL suite uses only `TEST_DATABASE_URL` and blocks a matching production database name and endpoint, including equivalent Neon direct and pooled hostnames.
- POST booking rejects unsigned callers with 401. Cancellation rejects a different signed-in owner with 403 and retains the booking. Staff write routes and the MCP tools check roles through the application services.
- Sessions expire after 24 hours. Cookie attributes include `HttpOnly` to deny script access, `Secure` in production to require HTTPS, `SameSite=Lax` to constrain cross-site use, and `Path=/` for application routes. Sign-in rotates the session, and sign-out clears the cookie and revokes the database row. Browser cross-site form submissions are rejected.
- Google sign-in uses a server-side code exchange with PKCE and a browser-bound, expiring state consumed atomically. The server verifies the ID token signature, issuer, audience, expiry and nonce before using the verified email and stable Google subject. An existing account with a third-party hosted address needs an authenticated linking action.
- The initial secret search covered the tracked files, Lab 4 additions and eight commits visible in this clone. Flagged examples resolved to test fixture strings and a historical placeholder URL in `.env.example`. The real dotenv file and environment values were outside the review. The owner still needs to inspect their final staged diff and repeat the history check.
- Render terminates inbound HTTPS. Node requires certificate and hostname verification for the outbound PostgreSQL connection. The approved Neon test connection passed the client-side TLS check. Public HTTPS was verified on Render. Database persistence through a production redeploy remains to be demonstrated. [Render web service TLS](https://render.com/docs/web-services), [Neon secure connections](https://neon.com/docs/connect/connect-securely).

How I checked: Ran the authorization, OAuth and error tests with fake Google responses, checked the encrypted and authorized PostgreSQL client socket, and scanned tracked files and visible patch history with output limited to filenames and match categories.

## 7. Known gaps ranked by risk

1. **Production inventory and persistence.** The owner confirmed the live list was empty. After approval, seed demo inventory, book a future interval and confirm the same booking survives a Render redeploy. The rollback timing and deploy-gating drill are still pending.
2. **Live session follow-up.** The owner verified Google sign-in. Complete live logout and, if demonstrated with an existing local account, verified-email linking.
3. **Production accessibility.** Repeat the locally verified flow on a real phone and with a spoken screen reader.
4. **Provider verification.** The booking model was tested with fake responses and with the key absent. If the owner enables the provider, verify the live result using non-personal fixture data, record actual billing usage and confirm the configured model identifier.

How I checked: Compared the course checklist against local evidence and the missing dashboard checks. The final risk order and personal observations belong to the owner.

## 8. Model feature

The booking UI sends the selected UTC interval and candidate workstation IDs to the third-party model when configured. The prompt excludes the user's email, account ID, session and booking history. The app checks the returned workstation and proposed interval against live availability before displaying it. The model response never writes a booking.

If the model is down, rate-limited, times out or returns an invalid suggestion, the app offers a checked local option when one is free. The booking form remains usable. The provider documents redirecting requests for the configured `gemini-2.5-flash` alias to Gemini 3.5 Flash-Lite as of 2026-12-01. The paid standard rate checked 2026-12-22 is $0.30 per million text input tokens and $2.50 per million output tokens including thinking. At an illustrative 150 input and 100 total output tokens, one request would cost $0.000295. Those token counts are assumptions for the estimate. [Google model changelog](https://aistudio.google.com/docs/changelog#12-01-2026), [Google Gemini API pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite).

How I checked: A fake provider captured the outgoing prompt. Tests exercised valid results, unavailable workstations, invalid intervals, HTTP failures and timeout. Chromium captured the pending state and local fallback with the key absent. No live model call was made for this report.

## 9. MCP

The Render Docker service exposes the web app. MCP remains a separate standard-input/output process launched with `npm run --silent mcp` next to an authorized client. A valid session token resolves to one application user and retains that user's role. Any authenticated user can call `available_workstations`. A student can call `my_bookings` and `book_workstation` as themselves. The existing course lecture tools are independent of project booking data.

How I checked: Read the MCP transport and session lookup, and ran its automated authorization tests. They exercise unsigned access, student-only permissions, attempted impersonation and booking conflicts.


## Exercise 5 — Production verification (2026-12-28)

- Production commit: `830ba88`.
- GitHub Actions passed on the main branch.
- Render automatic deployment succeeded in 44.3 seconds.
- Applied the existing `seeds/production-demo.sql` script to the production PostgreSQL database.
- Verified that both demo workstations appeared in the live application.
- Successfully created a booking for Demo Workstation 1.
- Verified that My bookings displayed the selected local time correctly (14:00–15:00).
- Verified that an overlapping booking was rejected with a readable error message.
- Successfully cancelled the test booking and signed out.

Remaining limitations: booking persistence across a redeployment, explicit time verification after page reload, live account linking and live model-provider verification have not been independently confirmed.