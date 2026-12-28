# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## Exercise 1

- Used ChatGPT to understand the MCP protocol and the purpose of each step.
- Used ChatGPT to review errors in `server.js`, especially the `if / else if` structure and JSON-RPC error handling.
- Used Gemini CLI to connect to the MCP server and test real tool usage.
- Asked Gemini: `What does lecture 7 cover?`
- Gemini selected and called the `find_lecture` tool successfully.
- Ran a description experiment by changing the `find_lecture` description to `Returns course data.` and testing the same question again.

## 2026-11-03 · Build Slice 1

- Goal: build Slice 1 from `SPEC.md`: sign-in and the database-backed workstation list.
- Delegated: planning, database setup, local sign-in, protected `/workstations` route, seeded data, and tests for AC-9, AC-10 and AC-11.
- Checkpoints: reviewed the plan before build, verified the SQLite database contained real rows, signed in with the seeded account, deleted a workstation row and confirmed it disappeared after reload, and tested unauthenticated `/workstations` access with `curl`.
- Went wrong: the agent described the list as showing "available" workstations even though booking and time-slot availability logic is not part of Slice 1.
- Changed by hand: updated `SPEC.md` so Slice 1 is explicitly a database-backed workstation list only.

## 2026-11-17 · Exercise 3 plan

- Goal: build Slice 2, booking a workstation with conflict handling and cancellation.
- Autonomy: the agent may work only within one approved step at a time; I review the diff before every commit.
- Checkpoints: review the plan before any code, run `npm test` before every commit, inspect every staged diff, and require permission for everything listed under `Always ask before`.



### Final plan

1. Migration
   - Create `migrations/002_bookings.sql`.
   - Do not modify existing files in this step.

2. Service + rule tests
   - Create `src/data/bookings.js`.
   - Create `src/services/bookings.js`.
   - Reject past bookings.
   - Reject invalid time ranges.
   - Reject overlapping bookings.
   - Enforce ownership for cancellation.
   - Add tests for the relevant AC ids.

3. Endpoints + API tests
   - Add `POST /bookings`.
   - Add `DELETE /bookings/:id`.
   - Return 401, 409, 422 and 204 where appropriate.

4. Authorization
   - Unsigned users receive 401 in the HTTP/auth layer.
   - Signed-in non-owners receive 403 from the service layer.

5. UI
   - Add booking UI with loading, empty and readable error states.

Changed in review: the first plan tried to put the migration into `src/db.js`, so I changed it to a new numbered migration file. I also clarified that past bookings must be rejected, the UI must include loading/empty/error states, and 401 must stay separate from 403.

## Architecture note

- Route: `src/server.js` handles the HTTP routes for creating and cancelling bookings and renders the workstation page.
- Service: `src/services/bookings.js` contains booking business rules such as future-time validation, overlap detection, and ownership checks.
- Data: `src/data/bookings.js` contains SQL queries for creating, reading, and deleting bookings.
- View: the workstation and booking UI is rendered from `src/server.js` as HTML and JavaScript.
- State: booking data is stored in the SQLite database, while login sessions are kept in server memory.
- REST: `POST /bookings` creates a booking and `DELETE /bookings/:id` cancels a booking.

### Request trace

A booking request starts in `src/server.js` at `POST /bookings`.
The route checks authentication and passes the booking data and current user id to `createBooking()` in `src/services/bookings.js`.
The service validates the future time, time range, and overlap rule.
If the request is valid, the service calls `createBooking()` in `src/data/bookings.js`.
The data layer inserts the booking into the SQLite `bookings` table.
The HTTP route then returns `201 Created` to the client.

Mismatch:
- The UI is rendered directly inside `src/server.js` instead of using a separate view/template file, so the view layer is mixed with the HTTP route file.

## What the agent did that I did not ask for

- The agent tried to modify `src/db.js` to run or duplicate the bookings migration even though the migration was already defined in `migrations/002_bookings.sql`.
- The agent initially removed the direct service-layer tests while adding API tests, so I asked it to restore the service tests and keep both test levels.
- The agent tried to run `npm run coverage` even though I had only asked it to run `npm test`.
- The agent initially accessed booking data directly from the route layer, so I changed the design to use `src/services/bookings.js` between the route and data layers.
- The agent suggested changing test or database initialization before we had confirmed the actual failure, so I rejected those changes until the failing tests showed what was required.

## 2026-12-02 · Exercise 3 completion

- Goal: Complete all remaining Exercise 3 requirements and pass the checker with 18/18.
- Delegated: Model integration, timeout and fallback handling, project-specific MCP tools, shared session authentication, and implementation of AC-2, AC-7 and AC-8.
- Checkpoints: Reviewed implementation plans, approved changes individually, checked authorization rules, and ran automated tests and the Exercise 3 checker manually.
- Went wrong: Gemini encountered API rate limits, incomplete responses, timeout test failures, and session integration errors.
- Changed by hand: Requested corrections to session migrations, timeout handling, service-layer separation and database error handling. Updated the traceability table and excluded local session cookies and temporary databases using .gitignore.
- Result: 28/28 automated tests passed and 18/18 Exercise 3 checks passed.
## 2026-12-22 · Exercise 4 deployment and readiness

- Goal: Audit the existing deployment changes, prepare the container and Render configuration, enforce coverage, and collect usability and failure evidence.
- Delegated: Repository and course review, container recipe, coverage gates, HTTP error handling, browser UI, booking suggestion surface and readiness report.
- Checkpoints: Confirmed the starting checker score of 9/14. Re-ran the original 45 tests with loopback access. Once the service coverage gate was active, it reported 95.33% branch coverage. Built the Docker image and checked the local health response against an in-memory SQLite fixture. Used a temporary Chromium container for browser verification.
- Went wrong: The sandbox denied loopback sockets and Docker daemon access on the initial checks. The commands succeeded with the required permission. The inherited coverage script printed a report without enforcing either threshold. The first Chromium run counted the vertical scrollbar as horizontal overflow. The next run corrected the viewport comparison and expanded shorthand hex values in the contrast calculation.
- Changed by hand: Pending the owner's review. The Render deployment, Google credentials, and personal course observations are owner actions. No false claim of a live deployment was made.
- Final local result: 53 tests passed. Service lines, branches and functions each reached 100%. Overall server-source line coverage reached 87.98%. Exercise 3 passed 18/18 and Exercise 4 returned 27/29. The missing public URL and unticked UI checks account for the two local failures. PostgreSQL integration and changes to browser authentication are pending approval.

## 2026-12-22 · Exercise 4 authentication and final checks

- Goal: Complete approved Google sign-in, verified-email linking, session rotation and logout, then finish the browser and PostgreSQL evidence.
- Checkpoints: Google authorization code, PKCE, signed ID-token validation, verified-email linking, state expiry and replay, password login, and session revocation passed against fake responses. The approved isolated PostgreSQL suite passed 6/6. Chromium completed keyboard-only booking and staff workflows, and measured the slowest loading message at 18.7 ms.
- Went wrong: The initial TLS test asked PostgreSQL whether the proxy-to-compute connection was encrypted. Neon terminates the client connection at its proxy, so the test was corrected to check the driver's encrypted and certificate-authorized socket. A separate cold connection hit the 2.5-second pool deadline. The pool now allows 10 seconds for a connection while the HTTP health probe keeps its separate three-second deadline. The final rerun passed.
- Final local result: 61 automated tests passed. Service coverage reached 100% of lines, branches and functions, and overall server-source line coverage reached 90.59%. Exercise 3 passed 18/18. Exercise 4 passed 28/29 locally. Render setup, live Google sign-in, the public URL and review before submission are external checkpoints.

## 2026-12-22 · Exercise 4 live verification and demo inventory

- Confirmed the production HTTPS title, signed-out workstation redirect and database-backed health response. The owner reported successful Google sign-in and an empty production workstation list.
- Traced production startup to PostgreSQL migrations that create schema without inventory. Prepared a separate transactional demo seed and verified it on session-local tables in the approved isolated PostgreSQL suite. Production execution still requires approval.
- Recorded the verified live URL and ran the unchanged Exercise 4 checker. It passed 34/34. Live booking, logout and persistence remain owner verification steps until a demo workstation is available.

## 2026-12-28 · Exercise 5 peer review and fixes

- Goal: Review the Club Events project, evaluate the findings from my peer's review, fix confirmed issues and prepare the defence notes.
- Delegated: Code review, architecture analysis, regression test preparation and implementation of confirmed fixes.
- Checkpoints: Reviewed the peer's repository at commit cf0dc77 using two separate Gemini CLI sessions with different prompts. Manually inspected the reported findings and recorded evidence and verdicts in REVIEW.md.
- Went wrong: Agent quota limitations interrupted the workflow. Both review passes identified the same architectural limitation, so additional manual inspection was necessary.
- Changed by hand: Completed REVIEW.md and DEFENSE.md, evaluated the findings and documented the remaining project limitations.
- Fixes: Separated domain error codes from HTTP status codes (R4) and corrected browser-local booking time display (R5). Both fixes followed the test-first regression process.
- Result: 69 automated tests passed. Service coverage reached 100% for lines, branches and functions. Overall line coverage reached 86.33%. The Exercise 5 checker passed 16/16.
- Remaining verification: Final test run, coverage check and verification of the deployed version.
