export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function page(title, content, { account = '', layout = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} - University Lab Booking</title>
  <link rel="stylesheet" href="/assets/app.css">
  <script src="/assets/app.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="shell header-inner">
      <a class="brand" href="/">University Lab Booking</a>
      ${account}
    </div>
  </header>
  <main class="shell ${layout}" id="main">
    ${content}
  </main>
</body>
</html>`;
}

export function loginPage({ message = '', google = false } = {}) {
  return page('Sign In', `
    <section class="panel sign-in">
      <h1>Sign in</h1>
      <p class="muted">Book a workstation or manage your university labs.</p>
      ${message ? `<p class="feedback error" role="alert">${escapeHtml(message)}</p>` : ''}
      <form class="stack" method="POST" action="/login" data-navigation="Signing in…">
        <label>Email <input type="email" name="email" autocomplete="username" required></label>
        <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
        <button type="submit">Sign in</button>
        <p class="status-slot" role="status"></p>
      </form>
      ${google ? `
        <form class="stack" method="POST" action="/api/auth/google" data-navigation="Opening Google sign-in…">
          <button type="submit" class="secondary">Sign in with Google</button>
          <p class="status-slot" role="status"></p>
        </form>` : ''}
    </section>
  `, { layout: 'sign-in-shell' });
}

export function errorPage(title, message, href = '/', link = 'Go to home') {
  return page(title, `
    <section class="panel">
      <h1>${title}</h1>
      <p class="feedback error">${escapeHtml(message)}</p>
      <a class="button secondary" href="${href}">${link}</a>
    </section>
  `);
}

function workstationList(labs) {
  if (labs.length === 0) {
    return '<p id="noWorkstations" class="empty">No workstations available. Choose another date or check back later.</p>';
  }
  return `<ul class="labs">${labs.map(lab => `
    <li data-lab-id="${lab.id}">
      <h3>${escapeHtml(lab.name)}</h3>
      <ul>${lab.workstations.map(ws => `<li data-workstation-id="${ws.id}">${escapeHtml(ws.name)}</li>`).join('')}</ul>
    </li>`).join('')}</ul>`;
}

function bookingTime(value, localize, prefix = '') {
  const timestamp = value instanceof Date ? value.toISOString() : value;
  const label = escapeHtml(timestamp);
  // An offset is required to localize older SQLite text without guessing its time zone.
  if (localize && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)) {
    const instant = new Date(timestamp);
    if (!Number.isNaN(instant.getTime())) {
      return `<span>${prefix}<time datetime="${instant.toISOString()}">${label}</time></span>`;
    }
  }
  return `<span>${prefix}${label}</span>`;
}

function bookingList(bookings, user) {
  const localize = user.role === 'student';
  return `
    <p id="noBookings" class="empty" ${bookings.length ? 'hidden' : ''}>
      ${user.role === 'staff' ? 'No bookings yet. New student bookings will appear here.' : 'No bookings yet. Use the form above to reserve a workstation.'}
    </p>
    <ul class="bookings" id="bookingsList">${bookings.map(booking => `
      <li data-booking-id="${booking.id}">
        <div>
          <strong>Workstation ID: ${booking.workstation_id}</strong>
          ${user.role === 'staff' ? `<span>User ID: ${booking.user_id}</span>` : ''}
          ${bookingTime(booking.start_time, localize)}
          ${bookingTime(booking.end_time, localize, 'to ')}
        </div>
        ${user.role === 'student' && booking.user_id === user.id ? '<button type="button" class="secondary cancel-btn">Cancel booking</button>' : ''}
      </li>`).join('')}</ul>`;
}

function studentForms(options, hasWorkstations) {
  return `
    <section class="panel" aria-labelledby="book-title">
      <h2 id="book-title">Book a workstation</h2>
      <form id="bookingForm" class="stack">
        <label>Workstation
          <select id="workstationId" required ${hasWorkstations ? '' : 'disabled'}>
            <option value="">Select a workstation</option>
            ${options}
          </select>
        </label>
        <div class="form-grid">
          <label>Start time <input type="datetime-local" id="startTime" required></label>
          <label>End time <input type="datetime-local" id="endTime" required></label>
        </div>
        <button type="submit" id="submitBtn" ${hasWorkstations ? '' : 'disabled'}>Book workstation</button>
        <p id="bookingStatus" class="status-slot" role="status"></p>
      </form>
    </section>
    <section class="panel assistant-panel" aria-labelledby="suggest-title">
      <h2 id="suggest-title">Booking suggestion</h2>
      <p class="muted">Set a start and end time above. Getting a suggestion may send those times and available workstation IDs to the model provider.</p>
      <button type="button" id="suggestButton" class="secondary" ${hasWorkstations ? '' : 'disabled'}>Get a suggestion</button>
      <p id="suggestionStatus" class="status-slot" role="status"></p>
    </section>`;
}

function staffForms(options) {
  return `
    <section class="panel" aria-labelledby="staff-title">
      <h2 id="staff-title">Staff management</h2>
      <div class="form-grid">
        <form class="stack" method="POST" action="/labs" data-staff>
          <h3>Add lab</h3>
          <label>Lab name <input type="text" name="name" required></label>
          <button type="submit">Add lab</button>
          <p class="status-slot" role="status"></p>
        </form>
        <form class="stack" method="POST" action="/workstations" data-staff>
          <h3>Add workstation</h3>
          <label>Lab
            <select name="lab_id" required>
              <option value="">Select a lab</option>
              ${options}
            </select>
          </label>
          <label>Workstation name <input type="text" name="name" required></label>
          <button type="submit" ${options ? '' : 'disabled'}>Add workstation</button>
          <p class="status-slot" role="status">${options ? '' : 'Add a lab before adding a workstation.'}</p>
        </form>
      </div>
    </section>`;
}

export function workstationsPage({ user, day, labs, allLabs, bookings, google }) {
  const workstationOptions = labs.flatMap(lab => lab.workstations.map(ws =>
    `<option value="${ws.id}">${escapeHtml(lab.name)} · ${escapeHtml(ws.name)}</option>`
  )).join('');
  const labOptions = allLabs.map(lab => `<option value="${lab.id}">${escapeHtml(lab.name)}</option>`).join('');
  return page('Available Workstations', `
    <h1>Available labs and workstations</h1>
    <div class="dashboard">
      <section class="panel availability" aria-labelledby="available-title">
        <h2 id="available-title">Workstations</h2>
        <form method="GET" action="/workstations" class="filter" data-navigation="Checking availability…">
          <label>Date <input type="date" name="day" value="${escapeHtml(day)}"></label>
          <button type="submit">Filter by date</button>
          <p class="status-slot" role="status"></p>
        </form>
        <div id="workstationResults">${workstationList(labs)}</div>
      </section>
      <div class="stack">
        ${user.role === 'student' ? studentForms(workstationOptions, Boolean(workstationOptions)) : ''}
        ${user.role === 'staff' ? staffForms(labOptions) : ''}
        <section class="panel" aria-labelledby="bookings-title">
          <h2 id="bookings-title" tabindex="-1">${user.role === 'staff' ? 'All bookings' : 'My bookings'}</h2>
          <p id="cancellationStatus" class="status-slot" role="status"></p>
          ${bookingList(bookings, user)}
        </section>
      </div>
    </div>`, {
    account: `<div class="account"><span>${escapeHtml(user.email)} · ${escapeHtml(user.role)}</span>${google ? `<form method="POST" action="/api/auth/google" data-navigation="Opening Google sign-in…">
        <button type="submit" class="secondary">Link Google account</button>
        <span class="account-status" role="status"></span>
      </form>` : ''}
      <form method="POST" action="/logout" data-navigation="Signing out…">
        <button type="submit" class="secondary">Sign out</button>
        <span class="account-status" role="status"></span>
      </form>
    </div>`,
    layout: 'workspace',
  });
}
