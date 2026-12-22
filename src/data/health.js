import { get, getDb, isPostgres } from '../db.js';

export async function pingDatabase() {
  if (isPostgres()) {
    await getDb().query({ text: 'SELECT 1', query_timeout: 2500 });
  } else {
    await get('SELECT 1');
  }
  return true;
}
