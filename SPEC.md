# University Lab Booking

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option

Lab booking.

## Goals

- A student can sign in, see available lab workstations for a selected day, and book an available time slot.
- Lab staff can manage labs and workstations and view all current bookings.

## Non-goals

- No online payments for lab bookings.
- No email or push notifications.
- No native mobile application; the project will use a responsive web interface.

## Constraints

- The backend will use Node.js with Express and a relational database.
- Passwords are never stored as readable text; they are stored only as secure hashes.

## The model feature

- Model: Gemini 2.5 Flash, used to suggest suitable workstation booking times based on the student's request.
- Input: The student's preferred day, time range, and requested lab or workstation requirements.
- Output: A suggested booking time and workstation option for the student to review before booking.
- When it fails: If the model is unavailable, slow, rate-limited, or returns an invalid suggestion, the user sees a message and can continue by choosing an available workstation manually.

## Auth

- Local: Students and lab staff can sign in with e-mail and password, with passwords stored only as secure hashes.
- Provider: Sign in with Google using the server-side authorization flow.
- Linking: If a verified Google account uses the same e-mail address as an existing local account, both sign-in methods lead to the same user account instead of creating a duplicate.

## MCP tools

| Tool | What it does | Who may call it |
| --- | --- | --- |
| `available_workstations` | Lists workstations that are available for a selected day and time range. | signed-in users |
| `my_bookings` | Lists the current bookings belonging to the signed-in student. | the signed-in student |
| `book_workstation` | Creates a booking for an available workstation and refuses conflicting bookings. | the signed-in student |


## UI



Node.js with Express for the backend and plain HTML, CSS and JavaScript for the frontend. The main screens are the sign-in page, the available workstations list, the student's bookings page, and a staff management page.

## Architecture

<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->
     ## Architecture

### Request trace

A booking request starts in `src/server.js` at `POST /bookings`.
The route checks authentication and passes the booking data and current user id to `createBooking()` in `src/services/bookings.js`.
The service validates the future time, time range, and overlap rule.
If the request is valid, the service calls `createBooking()` in `src/data/bookings.js`.
The data layer inserts the booking into the SQLite `bookings` table.
The HTTP route returns the created booking as JSON with `201 Created`.

In the browser, the booking view is rendered from `src/server.js`. The page JavaScript keeps the current form and loading/error state in DOM elements and sends the REST request with `fetch('/bookings', ...)`.

For cancellation, the browser calls `DELETE /bookings/:id`. The route in `src/server.js` checks authentication and calls `cancelBooking()` in `src/services/bookings.js`. The service checks ownership and then calls the data layer in `src/data/bookings.js` to delete the row.

Mismatch:
The UI and browser-side JavaScript are rendered directly inside `src/server.js` instead of separate view and client files. I left this structure because the project currently uses plain HTML and JavaScript rendered by Express, and splitting it into separate frontend files was outside this slice.

## Acceptance criteria

<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 a booking that overlaps another is refused with 409', ...).
     Say who acts, what they see, and what must be true in the database. -->

- [AC-1] A signed-in student who opens the labs page sees the available labs and workstations.
- [AC-2] A student who selects a day sees the workstations available for that day.
- [AC-3] A student who books an available workstation sees a confirmation, and a new booking row appears in the database.
- [AC-4] A student who tries to book an occupied time slot sees an error, and no duplicate booking row is created.
- [AC-5] A student who cancels their own booking sees the booking removed from their booking list.
- [AC-6] A student cannot cancel another student's booking.
- [AC-7] Lab staff can add a new lab or workstation, and the new item appears in the relevant list.
- [AC-8] Lab staff can view all bookings, while a student sees only their own bookings.

### Slice 1: sign-in and the database-backed workstation list

- [AC-9] A visitor who opens the workstations list without signing in is redirected to the sign-in page.
- [AC-10] After signing in with a seeded student account, the workstations list shows the seeded workstation rows from the database.
- [AC-11] Deleting one workstation row from the database and reloading the page removes that workstation from the list.


### Slice 2: book a workstation

- [AC-12] A signed-in student can create a booking for an existing workstation with a valid future start and end time, and the booking is stored in the database.
- [AC-13] A booking that overlaps an existing booking for the same workstation is refused with 409, and no second booking row is created.
- [AC-14] A request with an invalid time range, where the end is not after the start, is refused with 422 and no booking is created.
- [AC-15] A signed-out visitor who tries to create a booking receives 401 and no booking is created.
- [AC-16] A student can cancel their own booking and receives 204, and the booking row is removed.
- [AC-17] A signed-in student who tries to cancel another student's booking receives 403, and the booking remains in the database.

## Traceability

| Criterion | Test |
| --- | --- |
| AC-1 | AC-1 & AC-10: Signed-in student views workstations |
| AC-2 | AC-2: Date-based workstation availability filtering and invalid date handling |
| AC-3 | AC-3 & AC-12: Successful booking creation |
| AC-4 | AC-4 & AC-13: Overlapping booking is refused with 409 |
| AC-5 | AC-5 & AC-16: Student cancels their own booking |
| AC-6 | AC-6 & AC-17: Non-owner cancellation is refused with 403 |
| AC-7 | AC-7: Authorized staff can add labs and workstations |
| AC-8 | AC-8: Role-based booking visibility |
| AC-9 | AC-9: Unauthenticated visitor is redirected to login |
| AC-10 | AC-1 & AC-10: Seeded workstation rows are displayed |
| AC-11 | AC-11: Deleted workstation disappears after reload |
| AC-12 | AC-3 & AC-12: Valid booking is stored in the database |
| AC-13 | AC-4 & AC-13: Overlapping booking is refused |
| AC-14 | AC-14: Invalid time range is refused with 422 |
| AC-15 | AC-15: Unauthenticated booking request receives 401 |
| AC-16 | AC-5 & AC-16: Own booking is cancelled with 204 |
| AC-17 | AC-6 & AC-17: Another student's booking cannot be cancelled |

## Spec vs result

- Passed: All 28 automated tests passed and the Exercise 3 checker returned 18/18.
- Implemented: Workstation booking, overlap prevention, cancellation, date-based availability, staff management, role-based booking visibility, model integration and three project-specific MCP tools.
- Missed or reinterpreted: Slice 1 initially displayed workstation data without actual time-slot availability filtering.
- Changed: Added availability filtering and replaced in-memory sessions with database-backed sessions shared by HTTP and MCP.