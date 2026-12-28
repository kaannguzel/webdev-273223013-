# Exercise 5 - Peer Review

Reviewed repository: https://github.com/dorukand/webdev-273223012
Reviewed commit: cf0dc77
Project: Club Events

## Findings

| ID | Title | Severity | Location | Source | Verdict | Evidence |
|---|---|---|---|---|---|---|
| R1 | Organizer authorization in the HTTP layer | Low | src/routes/eventRoutes.js:89-92 | Pass A, Pass B | Confirmed | The route checks the organizer role directly before calling the service. AGENTS.md requires business rules to reside in the service layer. |
| R2 | Missing third-party model disclosure in the suggestion form | Low | src/views/events.html:17-40, 208-217 | Manual | Confirmed | The inspected form does not explain that the event title, location and notes may be sent to Gemini. READINESS.md documents this data sharing. |
| R3 | MCP authorization test coverage | Low | checks/ex3.mjs:63-80, mcp-server/server.js | Manual | Unsure | The structural checker verifies service reuse and authentication-related code. The inspected evidence does not establish complete MCP authorization test coverage. |
| R4 | Incomplete accessibility measurement evidence | Low | docs/UI.md, Keyboard and accessibility | Manual | Confirmed | The touch target measurement documents nine organizer controls and four login controls. Measurements for student controls are not documented. This is an evidence gap. |

## Precision per pass

Pass A: Gemini CLI, read-only code review.

- Confirmed: 1
- False positives: 0
- Unsure: 0
- Precision: 1/1 = 100%

Pass B: Gemini CLI, fresh independent quality review with a different prompt.

- Confirmed: 1
- False positives: 0
- Unsure: 0
- Precision: 1/1 = 100%

Both passes identified R1. Positive observations about correctly implemented features are excluded from the finding counts. Each pass produced only one potential defect, so the precision result is based on a small sample.

## Confirmed issues no agent found

- R2: Missing information about third-party data sharing in the inspected model suggestion form.
- R4: Incomplete documented touch target measurement evidence.

## Review limitations

I inspected the source code, test file inventory and project documentation. The two agent passes were performed in separate Gemini sessions with different prompts.

I did not independently reproduce all runtime behavior, execute the full automated test suite or complete the browser accessibility checks during this review.

## Replies to the review of my project

- R1 - Disputed. The error-trigger endpoint is restricted to test mode. It is not enabled by the production configuration.
- R2 - Disputed. AC-5, AC-6 and AC-8 define booking ownership and staff visibility. Staff cancellation of student bookings is not required.
- R3 - Disputed as an established defect. MCP resolves the configured session, checks its validity and uses the authenticated user's identity. The shared-process risk was not reproduced, so this concern remains unverified.
- R4 - Fixed in commit 1268ed0. Booking services now return domain error codes, and the HTTP layer translates them into HTTP status codes. The regression test commit is 828cae5.
- R5 - Fixed in commit 3873783. Booking times are displayed in browser-local time while UTC storage and API timestamps are preserved. The regression test commit is 8a2a2e8.

Both fixes followed the red-green regression test process. GitHub Actions passed after each fix.