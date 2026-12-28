import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { workstationsPage } from '../src/views.js';

process.env.TZ = 'Europe/Sofia';

const appPath = fileURLToPath(new URL('../src/public/app.js', import.meta.url));
const appScript = readFileSync(appPath, 'utf8');
const booking = {
  id: 8,
  user_id: 1,
  workstation_id: 1,
  start_time: '2027-01-14T22:30:00.000Z',
  end_time: '2027-01-14T23:30:00.000Z',
};
const expectedLocalTimes = ['15/01/2027, 00:30', '15/01/2027, 01:30'];

class Element {
  constructor(tag = '') {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.listeners = new Map();
    this.text = '';
  }

  addEventListener(event, listener) {
    this.listeners.set(event, listener);
  }

  append(...children) {
    this.children.push(...children);
  }

  get textContent() {
    return this.text + this.children.map(child => child.textContent).join('');
  }

  set textContent(text) {
    this.text = text;
    this.children = [];
  }

  querySelectorAll(selector) {
    assert.equal(selector, 'time[datetime]');
    const descendants = this.children.flatMap(child => child.querySelectorAll(selector));
    return this.tag === 'time' && this.dateTime ? [this, ...descendants] : descendants;
  }
}

function loadBrowser({ renderedTimes = [], fetch } = {}) {
  const elements = Object.fromEntries([
    'bookingForm', 'submitBtn', 'bookingStatus', 'workstationId', 'startTime', 'endTime',
    'bookingsList', 'noBookings', 'suggestButton', 'suggestionStatus',
  ].map(id => [id, new Element()]));
  elements.bookingsList.append(...renderedTimes);
  const document = {
    getElementById: id => elements[id] ?? null,
    createElement: tag => new Element(tag),
    querySelectorAll(selector) {
      assert.ok(['[data-navigation]', '[data-staff]'].includes(selector));
      return [];
    },
  };
  const intl = {
    DateTimeFormat: function DateTimeFormat(locale = 'en-GB', options) {
      return new Intl.DateTimeFormat(locale, options);
    },
  };
  runInNewContext(appScript, { document, fetch, Intl: intl }, { filename: appPath });
  return elements;
}

function readBookingTimes(savedBooking, role = 'student') {
  const html = workstationsPage({
    user: { id: 1, role, email: 'fixture@example.com' },
    day: '', labs: [], allLabs: [], bookings: [savedBooking],
  });
  // The fixture only needs the time labels inside the one server-rendered booking.
  const list = html.match(/<ul\b[^>]*\bid="bookingsList"[^>]*>([\s\S]*?)<\/ul>/);
  assert.ok(list, 'the page includes the bookings list');
  return Array.from(list[1].matchAll(/<(time|span)\b([^>]*)>([^<]*)<\/\1>/g),
    ([, tag, attributes, text]) => {
      const element = new Element(tag);
      element.dateTime = attributes.match(/\bdatetime="([^"]*)"/)?.[1];
      element.textContent = text;
      return element;
    });
}

function visibleTimes(elements) {
  return elements.map(element => element.textContent.replace(/^to /, ''));
}

test('AC-3 & R5: submitting a booking sends UTC and immediately displays local times', async () => {
  let submitted;
  const elements = loadBrowser({
    fetch: async (path, request) => {
      submitted = { path, method: request.method, body: JSON.parse(request.body) };
      return { status: 201, ok: true, json: async () => booking };
    },
  });
  elements.workstationId.value = '1';
  elements.startTime.value = '2027-01-15T00:30';
  elements.endTime.value = '2027-01-15T01:30';
  await elements.bookingForm.listeners.get('submit')({ preventDefault() {} });

  assert.deepEqual(submitted, {
    path: '/bookings',
    method: 'POST',
    body: { workstation_id: '1', start_time: booking.start_time, end_time: booking.end_time },
  });
  assert.equal(elements.bookingStatus.textContent, 'Booking created. It is now in My bookings.');
  const [row] = elements.bookingsList.children;
  const [details, cancel] = row.children;
  assert.equal(cancel.textContent, 'Cancel booking');
  assert.deepEqual(visibleTimes(details.children.slice(1)), expectedLocalTimes);
});

for (const [source, savedBooking] of [
  ['SQLite strings', booking],
  ['PostgreSQL Dates', {
    ...booking, start_time: new Date(booking.start_time), end_time: new Date(booking.end_time),
  }],
]) {
  test(`R5: reloading My bookings displays local times from ${source}`, () => {
    const renderedTimes = readBookingTimes(savedBooking);
    const { bookingsList } = loadBrowser({ renderedTimes });
    assert.deepEqual(visibleTimes(bookingsList.children), expectedLocalTimes);
    assert.deepEqual(bookingsList.querySelectorAll('time[datetime]').map(time => time.dateTime),
      [booking.start_time, booking.end_time]);
  });
}

test('R5: reloading preserves legacy times without an offset', () => {
  const legacyTimes = ['2027-01-15T00:30:00', '2027-01-15T01:30:00'];
  const renderedTimes = readBookingTimes({ ...booking, start_time: legacyTimes[0], end_time: legacyTimes[1] });
  const { bookingsList } = loadBrowser({ renderedTimes });
  assert.deepEqual(visibleTimes(bookingsList.children), legacyTimes);
});

test('R5: the staff list retains its UTC display', () => {
  assert.deepEqual(visibleTimes(readBookingTimes(booking, 'staff')).slice(-2),
    [booking.start_time, booking.end_time]);
});
