function setStatus(element, message, style = '') {
  element.className = ['status-slot', style].filter(Boolean).join(' ');
  element.textContent = message;
}

for (const form of document.querySelectorAll('[data-navigation]')) {
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (form.dataset.submitting) return;
    form.dataset.submitting = 'true';
    form.querySelector('[role="status"]').textContent = form.dataset.navigation;
    // Let the pending message paint before handing control to browser navigation.
    requestAnimationFrame(() => requestAnimationFrame(() => form.submit()));
  });
}

async function request(path, method, body) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    const error = new Error('Request failed');
    if (response.status < 500) error.publicMessage = data.error;
    throw error;
  }
  return data;
}

function readableError(error, fallback) {
  return error.publicMessage || fallback;
}

function localTime(id) {
  return new Date(document.getElementById(id).value);
}

const bookingTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'short', timeStyle: 'short',
});

function displayBookingTime(element) {
  const instant = new Date(element.dateTime);
  if (!Number.isNaN(instant.getTime())) element.textContent = bookingTimeFormat.format(instant);
}

function appendBooking(booking) {
  const item = document.createElement('li');
  item.dataset.bookingId = booking.id;
  const details = document.createElement('div');
  const label = document.createElement('strong');
  label.textContent = `Workstation ID: ${booking.workstation_id}`;
  details.append(label);
  for (const [timestamp, prefix] of [[booking.start_time, ''], [booking.end_time, 'to ']]) {
    const line = document.createElement('span');
    const time = document.createElement('time');
    time.dateTime = timestamp;
    time.textContent = timestamp;
    displayBookingTime(time);
    line.textContent = prefix;
    line.append(time);
    details.append(line);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary cancel-btn';
  cancel.textContent = 'Cancel booking';
  item.append(details, cancel);
  document.getElementById('bookingsList').append(item);
  document.getElementById('noBookings').hidden = true;
}

const bookingForm = document.getElementById('bookingForm');
if (bookingForm) {
  const submit = document.getElementById('submitBtn');
  const status = document.getElementById('bookingStatus');
  bookingForm.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    setStatus(status, 'Submitting booking…');
    try {
      const booking = await request('/bookings', 'POST', {
        workstation_id: document.getElementById('workstationId').value,
        start_time: localTime('startTime').toISOString(),
        end_time: localTime('endTime').toISOString(),
      });
      appendBooking(booking);
      setStatus(status, 'Booking created. It is now in My bookings.', 'success');
    } catch (error) {
      setStatus(status, readableError(error, 'Booking could not be saved. Check your connection and try again.'), 'error');
    } finally {
      submit.disabled = false;
    }
  });

  const list = document.getElementById('bookingsList');
  for (const time of list.querySelectorAll('time[datetime]')) displayBookingTime(time);
  list.addEventListener('click', async event => {
    const button = event.target.closest('.cancel-btn');
    if (!button || !window.confirm('Cancel this booking?')) return;
    const item = button.closest('[data-booking-id]');
    const cancellation = document.getElementById('cancellationStatus');
    button.disabled = true;
    setStatus(cancellation, 'Canceling booking…');
    try {
      await request(`/bookings/${item.dataset.bookingId}`, 'DELETE');
      item.remove();
      document.getElementById('noBookings').hidden = list.childElementCount > 0;
      document.getElementById('bookings-title').focus();
      setStatus(cancellation, 'Booking canceled.', 'success');
    } catch (error) {
      button.disabled = false;
      button.focus();
      setStatus(cancellation, readableError(error, 'The booking could not be canceled. Try again.'), 'error');
    }
  });

  const suggest = document.getElementById('suggestButton');
  const suggestion = document.getElementById('suggestionStatus');
  suggest.addEventListener('click', async () => {
    const start = localTime('startTime');
    const end = localTime('endTime');
    if (!(start < end)) {
      setStatus(suggestion, 'Enter a start time and a later end time in the booking form.', 'error');
      return;
    }

    suggest.disabled = true;
    setStatus(suggestion, 'Checking availability and preparing a suggestion…');
    try {
      const result = await request('/suggestions', 'POST', {
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        workstation_id: document.getElementById('workstationId').value || null,
      });
      if (!result.workstation) {
        setStatus(suggestion, 'No workstation is free in this time range. Try another time.');
      } else {
        const times = [result.start_time, result.end_time].map(time => new Date(time).toLocaleString());
        const prefix = result.source === 'model' ? 'Model suggestion' : 'Model unavailable. Suggested local option';
        setStatus(suggestion, `${prefix}: ${result.workstation.name}, ${times.join(' to ')}. Review the booking form before reserving.`, 'success');
      }
    } catch (error) {
      setStatus(suggestion, readableError(error, 'Suggestions are unavailable. You can still book a workstation manually.'), 'error');
    } finally {
      suggest.disabled = false;
    }
  });
}

for (const form of document.querySelectorAll('[data-staff]')) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const status = form.querySelector('[role="status"]');
    const button = form.querySelector('button');
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    setStatus(status, 'Saving…');
    try {
      const item = await request(form.getAttribute('action'), 'POST', values);
      const select = document.querySelector('[name="lab_id"]');
      if (form.getAttribute('action') === '/labs') {
        select.add(new Option(item.name, item.id));
        select.form.querySelector('button').disabled = false;
        setStatus(select.form.querySelector('[role="status"]'), '');
      } else {
        const updated = await fetch(location.href);
        if (!updated.ok) throw new Error('The saved workstation could not be refreshed.');
        const page = new DOMParser().parseFromString(await updated.text(), 'text/html');
        const results = document.getElementById('workstationResults');
        results.replaceChildren(...page.getElementById('workstationResults').childNodes);
      }
      form.reset();
      setStatus(status, `${item.name} was added.`, 'success');
    } catch (error) {
      setStatus(status, readableError(error, 'The list could not be updated. Check the current list before retrying.'), 'error');
    } finally {
      button.disabled = false;
    }
  });
}
