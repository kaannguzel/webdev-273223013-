import { get, all, run, isPostgres } from '../db.js';

export async function getAllLabs() {
  const labs = await all('SELECT id, name FROM labs');
  const results = [];
  for (const lab of labs) {
    const workstations = await all('SELECT id, lab_id, name FROM workstations WHERE lab_id = ?', [lab.id]);
    results.push({
      ...lab,
      workstations,
    });
  }
  return results;
}

export async function getAllWorkstations() {
  return all('SELECT id, lab_id, name FROM workstations');
}

export async function getWorkstationById(id) {
  return get('SELECT id, lab_id, name FROM workstations WHERE id = ?', [id]);
}

export async function dbCreateLab(name) {
  const sql = isPostgres()
    ? 'INSERT INTO labs (name) VALUES (?) RETURNING id'
    : 'INSERT INTO labs (name) VALUES (?)';
  const result = await run(sql, [name]);
  return {
    id: result.lastInsertRowid,
    name,
  };
}

export async function dbCreateWorkstation(lab_id, name) {
  const sql = isPostgres()
    ? 'INSERT INTO workstations (lab_id, name) VALUES (?, ?) RETURNING id'
    : 'INSERT INTO workstations (lab_id, name) VALUES (?, ?)';
  const result = await run(sql, [lab_id, name]);
  return {
    id: result.lastInsertRowid,
    lab_id,
    name,
  };
}
