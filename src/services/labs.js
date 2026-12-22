import { getAllLabs, dbCreateLab, dbCreateWorkstation } from '../data/labs.js';
import { getAllBookings } from '../data/bookings.js';

export async function getLabsAndWorkstations() {
  return getAllLabs();
}

export async function getAvailableWorkstations({ day, start_time, end_time }) {
  if (day) {
    const parsed = Date.parse(day);
    if (isNaN(parsed)) {
      const err = new Error('Invalid date format');
      err.status = 422;
      throw err;
    }
  }

  const labs = await getAllLabs();
  const bookings = await getAllBookings();

  const targetDay = day || new Date().toISOString().split('T')[0];
  const defaultStart = new Date(`${targetDay}T09:00:00Z`);
  const defaultEnd = new Date(`${targetDay}T17:00:00Z`);

  const reqStart = start_time ? new Date(start_time) : defaultStart;
  const reqEnd = end_time ? new Date(end_time) : defaultEnd;

  return labs.map((lab) => {
    const availableWorkstations = lab.workstations.filter((ws) => {
      const wsBookings = bookings.filter((b) => b.workstation_id === ws.id);
      for (const b of wsBookings) {
        const bStart = new Date(b.start_time);
        const bEnd = new Date(b.end_time);
        if (bStart < reqEnd && bEnd > reqStart) {
          return false;
        }
      }
      return true;
    });

    return {
      ...lab,
      workstations: availableWorkstations,
    };
  }).filter((lab) => lab.workstations.length > 0);
}

export async function createLab(name, currentUser) {
  if (!currentUser) {
    const err = new Error('Unauthorized');
    err.status = 401;
    throw err;
  }
  if (currentUser.role !== 'staff') {
    const err = new Error('Forbidden: Staff role required');
    err.status = 403;
    throw err;
  }
  if (!name || !name.trim()) {
    const err = new Error('Lab name is required');
    err.status = 400;
    throw err;
  }
  return dbCreateLab(name.trim());
}

export async function createWorkstation({ lab_id, name }, currentUser) {
  if (!currentUser) {
    const err = new Error('Unauthorized');
    err.status = 401;
    throw err;
  }
  if (currentUser.role !== 'staff') {
    const err = new Error('Forbidden: Staff role required');
    err.status = 403;
    throw err;
  }
  if (!lab_id || !name || !name.trim()) {
    const err = new Error('Lab ID and workstation name are required');
    err.status = 400;
    throw err;
  }
  return dbCreateWorkstation(lab_id, name.trim());
}
