# UI checklist

Evidence below came from headless Chromium 141.0.7390.37 in a local browser container, with an in-memory SQLite fixture. Google controls were visible using fake configuration and no browser requests were sent to Google. Production verification belongs in [READINESS.md](../READINESS.md).

## Layout and typography

- [x] **One spacing scale and one type scale.**
  - how I checked: Inspected the shared `--space-*` and `--text-*` tokens in `src/public/app.css` and compared the sign-in and workstation renders.
- [x] **Responsive at 380, 768 and 1280 pixels wide.**
  - how I checked: Chromium reported matching document scroll and client widths of 365, 753 and 1280 CSS pixels at the three requested viewport widths. At the two narrower widths the vertical scrollbar occupied 15 pixels. Reviewed the 380 and 1280 pixel captures.
- [x] **Nothing jumps while the page loads.**
  - how I checked: Chromium's Layout Instability API recorded no unexpected shifts during the measured workstation load. Feedback regions reserve space as status messages change.

## The four states, on every screen

- [x] **Loading.**
  - how I checked: Timed the status-text changes from the submit or click event in Chromium. Password sign-in took 4.7 ms, date filtering 0.3 ms, booking 0.9 ms, suggesting 8.3 ms, cancellation 18.7 ms, adding a lab 4.9 ms, adding a workstation 1.2 ms and signing out 0.1 ms. Held the asynchronous requests in Chrome DevTools Protocol to capture their pending states.
- [x] **Empty.**
  - how I checked: Signed in as the fixture student with no bookings. My bookings explained how to create the first booking. Canceling the only booking restored this state.
- [x] **Error.**
  - how I checked: Booked the same workstation and interval twice. The second request returned a readable overlap message. The booking count stayed at one.
- [x] **Success.**
  - how I checked: Submitted a valid booking and saw the confirmation and a new row without navigating or reloading. Canceling removed the row and produced its own confirmation.

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.**
  - how I checked: Sent keyboard input through Chrome DevTools Protocol. Used Tab, arrow keys, digits and Enter to sign in, filter the date, select the workstation, enter the native date and time fields, book, cancel and sign out. Reopening the protected route returned to sign-in. The same browser run added a lab and workstation using the keyboard.
- [x] **The focused element is visible.**
  - how I checked: Tabbed into sign-in and checked that Chromium matched `:focus-visible` and computed a solid outline.
- [x] **Text contrast is at least 4.5:1.**
  - how I checked: A WCAG relative-luminance calculation run through Chrome DevTools Protocol measured the computed palette tokens. The lowest tested pair was muted text on the suggestion panel at 6.25:1.
- [x] **Every input has a label a screen reader reads.**
  - how I checked: Inspected wrapped labels on the login, booking, filtering and staff templates. Chromium reported form associations for every input and select in the student render, including Workstation in the accessibility tree. A spoken screen-reader test is part of the production follow-up.
- [x] **The page has a correct title and language.**
  - how I checked: Chromium returned the product-specific workstation title and `lang="en"`. Sign-in and error pages use the same document template.
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: Measured the rendered student form controls and header link in Chromium at all three viewport widths. The shortest measured edge was 44 CSS pixels.

## The model feature

- [x] **It shows that it is thinking.**
  - how I checked: Held the real suggestion request via Chrome DevTools Protocol and captured the pending message and disabled control.
- [x] **It shows when it failed, and the rest of the screen still works.**
  - how I checked: Started without a model key. The UI labeled the local option as a fallback, and a booking on the same page succeeded afterward. Automated fake-provider tests also exercised timeout and unexpected output.
- [x] **The user can tell the model's suggestion from a fact.**
  - how I checked: The capture shows the local result labeled as a suggested option. A fake-provider test exercised the model response and confirmed that the result came from real availability. The browser uses a separate “Model suggestion” label for that response.

## Decisions

- [x] **Dark mode, or a written decision to use one theme.**
  - what I decided and why: This release uses one light palette so the team can verify all text, focus and feedback colors together. A second palette would need its own contrast and interaction checks.

## Evidence

### Booking workflow

![Empty booking list](ui/booking-empty.png)
![Booking request pending](ui/booking-loading.png)
![Booking confirmation and new row](ui/booking-success.png)
![Readable overlap error](ui/booking-error.png)

### Suggestion workflow

![Suggestion request pending](ui/model-thinking.png)
![Local option when the model is unavailable](ui/model-fallback.png)

### Mobile

![Sign-in at 380 pixels](ui/mobile-sign-in.png)
![Workstation page at 380 pixels](ui/mobile-workspace.png)

### Keyboard and staff management

![Visible keyboard focus in the booking time control](ui/keyboard-booking.png)
![Sign-in page after keyboard logout](ui/keyboard-signed-out.png)
![Pending staff form](ui/staff-loading.png)
![Staff lab and workstation added](ui/staff-success.png)
