import { DomainError } from '../shared/domain.mjs';

function statement(db, sql, values) {
  const prepared = db.prepare(sql);
  return values.length ? prepared.bind(...values) : prepared;
}
function load(db, key) {
  return statement(db, 'SELECT value, revision FROM records WHERE kind = ? AND group_id = ? AND id = ?', key);
}
export async function get(db, key) {
  const row = await load(db, key).first();
  return row ? JSON.parse(row.value) : null;
}
export async function rows(db, sql, ...values) {
  const result = await statement(db, sql, values).all();
  return result.results.map(row => ({ id: row.id, value: JSON.parse(row.value) }));
}
export function list(db, kind, groupId = '') {
  return rows(db, 'SELECT id, value FROM records WHERE kind = ? AND group_id = ? ORDER BY id', kind, groupId);
}
function update(db, key, data, create) {
  const insert = 'INSERT INTO records (kind, group_id, id, value) VALUES (?, ?, ?, ?)';
  const sql = create ? insert : insert + ' ON CONFLICT (kind, group_id, id) DO UPDATE SET value = excluded.value, revision = revision + 1';
  return statement(db, sql, [...key, JSON.stringify(data)]);
}

export async function atomic(db, work) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const observed = new Map();
    const mutations = [];
    const read = async key => {
      const name = JSON.stringify(key);
      if (!observed.has(name)) {
        const row = await load(db, key).first();
        observed.set(name, { key, revision: row?.revision ?? 0, value: row ? JSON.parse(row.value) : null });
      }
      return observed.get(name).value;
    };
    const result = await work({
      get: read,
      getAll: (...keys) => Promise.all(keys.map(read)),
      set(key, data) {
        if (!observed.has(JSON.stringify(key))) throw new Error('Read the record before writing it.');
        mutations.push(update(db, key, data, false));
      },
      append(key, data) {
        mutations.push(update(db, key, data, true));
      }
    });
    if (!mutations.length) return result;
    // D1 runs the whole batch in one SQL transaction. Check every snapshot after
    // taking the write lock. A failed constraint rolls back every statement.
    const checks = [...observed.values()];
    const condition = 'COALESCE((SELECT revision FROM records WHERE kind = ? AND group_id = ? AND id = ?), 0) = ?';
    const sql = 'UPDATE mutation_guard SET valid = CASE WHEN ' + checks.map(() => condition).join(' AND ') +
      ' THEN 1 ELSE 0 END WHERE id = 1';
    const guard = statement(db, sql, checks.flatMap(({ key, revision }) => [...key, revision]));
    try {
      await db.batch([guard, ...mutations]);
      return result;
    } catch (error) {
      if (!String(error.message).includes('current_snapshot')) throw error;
    }
  }
  throw new DomainError('La caja está ocupada. Volvé a intentar.', 'unavailable');
}
