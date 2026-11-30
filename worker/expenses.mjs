import { dateId, identifier, label, requireValue, whole } from '../shared/domain.mjs';
import { categories, plannedUnits } from '../shared/expenses.mjs';
import { atomic, rows } from './storage.mjs';
import { profile, shopKey } from './ledger.mjs';

export async function writeExpense(db, uid, data) {
  const id = identifier(data.id);
  const key = ['expense', '', id];
  return atomic(db, async tx => {
    const user = await profile(tx.get, uid);
    requireValue(user.role === 'admin', 'Acceso exclusivo de administración.', 'permission-denied');
    const saved = await tx.get(key);
    if (data.action === 'void-expense') {
      requireValue(saved, 'Gasto inexistente.');
      const reason = label(data.reason);
      if (saved.voided) {
        requireValue(saved.voided.uid === uid && saved.voided.reason === reason, 'El gasto ya fue anulado.');
        return { ok: true };
      }
      tx.set(key, { ...saved, voided: { uid, name: user.name, reason, at: Date.now() } });
    } else {
      const unit = identifier(data.unit);
      requireValue(unit === 'general' || Object.hasOwn(plannedUnits, unit) || await tx.get(shopKey(unit)), 'Puesto inexistente.');
      requireValue(categories.includes(data.category), 'Categoría inválida.');
      const entry = { unit, date: dateId(data.date), category: data.category, amount: whole(data.amount, 1), description: label(data.description), uid };
      if (saved) {
        requireValue(Object.entries(entry).every(([k,v]) => saved[k] === v), 'La operación ya existe con otros datos.');
        return { ok: true };
      }
      tx.set(key, { ...entry, name: user.name, at: Date.now() });
    }
    tx.append(['audit','',crypto.randomUUID()], { action: data.action === 'void-expense' ? 'Anulación de gasto' : 'Registro de gasto', uid, at: Date.now(), data: { name: data.action === 'void-expense' ? saved.description : data.description, expenseId: id } });
    return { ok: true };
  });
}
export async function expenseReport(db, input) {
  const from = dateId(input.from), to = dateId(input.to);
  requireValue(from <= to, 'La fecha inicial debe ser anterior o igual a la final.');
  const result = await db.prepare(`SELECT group_id AS unit,
    SUM(json_extract(value,'$.totals.gross') - json_extract(value,'$.totals.voided')) AS sales
    FROM records WHERE kind='day' AND id BETWEEN ? AND ? GROUP BY group_id`).bind(from,to).all();
  const refunds = await db.prepare(`SELECT s.group_id AS unit, SUM(json_extract(e.value,'$.amount')) AS amount
    FROM records s JOIN records e ON e.kind='event' AND e.group_id=s.group_id || '/' || s.id
    WHERE s.kind='shift' AND json_extract(s.value,'$.date') BETWEEN ? AND ?
    AND json_extract(e.value,'$.kind')='cash-out' AND json_type(e.value,'$.origin')='object' GROUP BY s.group_id`).bind(from,to).all();
  const expenses = await rows(db, `SELECT id,value FROM records WHERE kind='expense' AND json_extract(value,'$.date') BETWEEN ? AND ?
    ORDER BY json_extract(value,'$.date') DESC, json_extract(value,'$.at') DESC, id DESC`, from,to);
  return { sales: result.results, refunds: refunds.results, expenses: expenses.map(r => ({ id:r.id, ...r.value })) };
}
