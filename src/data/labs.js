import { getDb } from '../db.js';

export function getAllLabs() {
  const db = getDb();
  const labsStmt = db.prepare('SELECT id, name FROM labs');
  const labs = labsStmt.all();

  const wsStmt = db.prepare('SELECT id, lab_id, name FROM workstations WHERE lab_id = ?');

  return labs.map((lab) => ({
    ...lab,
    workstations: wsStmt.all(lab.id),
  }));
}

export function getAllWorkstations() {
  const db = getDb();
  const stmt = db.prepare('SELECT id, lab_id, name FROM workstations');
  return stmt.all();
}

export function getWorkstationById(id) {
  const db = getDb();
  const stmt = db.prepare('SELECT id, lab_id, name FROM workstations WHERE id = ?');
  return stmt.get(id);
}

export function dbCreateLab(name) {
  const db = getDb();
  const stmt = db.prepare('INSERT INTO labs (name) VALUES (?)');
  const result = stmt.run(name);
  return {
    id: result.lastInsertRowid,
    name,
  };
}

export function dbCreateWorkstation(lab_id, name) {
  const db = getDb();
  const stmt = db.prepare('INSERT INTO workstations (lab_id, name) VALUES (?, ?)');
  const result = stmt.run(lab_id, name);
  return {
    id: result.lastInsertRowid,
    lab_id,
    name,
  };
}
