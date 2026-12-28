import {
  createBooking as dbCreateBooking,
  getBookingById,
  getBookingsForWorkstation,
  getBookingsByUser,
  getAllBookings,
  deleteBooking as dbDeleteBooking,
} from '../data/bookings.js';

function bookingError(code, message) {
  return Object.assign(new Error(message), { code });
}

export async function getUserBookings(userId) {
  return getBookingsByUser(userId);
}

export async function getBookings(currentUser) {
  if (!currentUser) {
    throw bookingError('BOOKING_UNAUTHENTICATED', 'Unauthorized');
  }
  if (currentUser.role === 'staff') {
    return getAllBookings();
  }
  if (currentUser.role === 'student') {
    return getBookingsByUser(currentUser.id);
  }
  throw bookingError('BOOKING_FORBIDDEN', 'Forbidden');
}

export async function createBooking({ workstation_id, user_id, start_time, end_time }) {
  const start = new Date(start_time);
  const end = new Date(end_time);
  const now = new Date();

  // Rule 1: start time must be in the future
  if (isNaN(start.getTime()) || start <= now) {
    throw bookingError('BOOKING_INVALID_START', 'Start time must be in the future');
  }

  // Rule 2: end time must be after start time
  if (isNaN(end.getTime()) || end <= start) {
    throw bookingError('BOOKING_INVALID_END', 'End time must be after start time');
  }

  // Rule 3: overlapping booking for the same workstation must be refused
  const existingBookings = await getBookingsForWorkstation(workstation_id);
  for (const existing of existingBookings) {
    const exStart = new Date(existing.start_time);
    const exEnd = new Date(existing.end_time);

    // Overlap condition: existing_start < new_end AND existing_end > new_start
    if (exStart < end && exEnd > start) {
      throw bookingError('BOOKING_CONFLICT', 'Booking overlaps with an existing booking');
    }
  }

  return dbCreateBooking({ workstation_id, user_id, start_time, end_time });
}

export async function cancelBooking(bookingId, currentUser) {
  const booking = await getBookingById(bookingId);
  if (!booking) {
    throw bookingError('BOOKING_NOT_FOUND', 'Booking not found');
  }

  // Rule 4: cancellation must check ownership
  if (!currentUser || booking.user_id !== currentUser.id) {
    throw bookingError('BOOKING_FORBIDDEN', 'Forbidden: cannot cancel another student\'s booking');
  }

  await dbDeleteBooking(bookingId);
  return true;
}
