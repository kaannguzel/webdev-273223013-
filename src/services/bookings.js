import {
  createBooking as dbCreateBooking,
  getBookingById,
  getBookingsForWorkstation,
  getBookingsByUser,
  getAllBookings,
  deleteBooking as dbDeleteBooking,
} from '../data/bookings.js';

export async function getUserBookings(userId) {
  return getBookingsByUser(userId);
}

export async function getBookings(currentUser) {
  if (!currentUser) {
    const err = new Error('Unauthorized');
    err.status = 401;
    throw err;
  }
  if (currentUser.role === 'staff') {
    return getAllBookings();
  }
  if (currentUser.role === 'student') {
    return getBookingsByUser(currentUser.id);
  }
  const err = new Error('Forbidden');
  err.status = 403;
  throw err;
}

export async function createBooking({ workstation_id, user_id, start_time, end_time }) {
  const start = new Date(start_time);
  const end = new Date(end_time);
  const now = new Date();

  // Rule 1: start time must be in the future
  if (isNaN(start.getTime()) || start <= now) {
    const err = new Error('Start time must be in the future');
    err.status = 422;
    throw err;
  }

  // Rule 2: end time must be after start time
  if (isNaN(end.getTime()) || end <= start) {
    const err = new Error('End time must be after start time');
    err.status = 422;
    throw err;
  }

  // Rule 3: overlapping booking for the same workstation must be refused
  const existingBookings = await getBookingsForWorkstation(workstation_id);
  for (const existing of existingBookings) {
    const exStart = new Date(existing.start_time);
    const exEnd = new Date(existing.end_time);

    // Overlap condition: existing_start < new_end AND existing_end > new_start
    if (exStart < end && exEnd > start) {
      const err = new Error('Booking overlaps with an existing booking');
      err.status = 409;
      throw err;
    }
  }

  return dbCreateBooking({ workstation_id, user_id, start_time, end_time });
}

export async function cancelBooking(bookingId, currentUser) {
  const booking = await getBookingById(bookingId);
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  // Rule 4: cancellation must check ownership (403 in service layer)
  if (!currentUser || booking.user_id !== currentUser.id) {
    const err = new Error('Forbidden: cannot cancel another student\'s booking');
    err.status = 403;
    throw err;
  }

  await dbDeleteBooking(bookingId);
  return true;
}
