import { get, all, run, isPostgres } from '../db.js';

export async function createBooking({ workstation_id, user_id, start_time, end_time }) {
  const sql = isPostgres()
    ? 'INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES (?, ?, ?, ?) RETURNING id'
    : 'INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES (?, ?, ?, ?)';

  try {
    const result = await run(sql, [workstation_id, user_id, start_time, end_time]);
    return {
      id: result.lastInsertRowid,
      workstation_id,
      user_id,
      start_time,
      end_time,
    };
  } catch (err) {
    if (err.code === '23P01' || (err.message && err.message.includes('exclude_overlapping_bookings'))) {
      const conflictErr = new Error('Booking overlaps with an existing booking');
      conflictErr.code = 'BOOKING_CONFLICT';
      throw conflictErr;
    }
    throw err;
  }
}

export async function getBookingById(id) {
  return get('SELECT * FROM bookings WHERE id = ?', [id]);
}

export async function getBookingsByUser(user_id) {
  return all('SELECT * FROM bookings WHERE user_id = ?', [user_id]);
}

export async function getBookingsForWorkstation(workstation_id) {
  return all('SELECT * FROM bookings WHERE workstation_id = ?', [workstation_id]);
}

export async function getAllBookings() {
  return all('SELECT * FROM bookings');
}

export async function deleteBooking(id) {
  await run('DELETE FROM bookings WHERE id = ?', [id]);
}
