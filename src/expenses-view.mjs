import { brl, dayLabel, esc, option } from './view.mjs';
import { expenseUnits } from '../shared/expenses.mjs';

export function expensesPage(stores, finance) {
  const units = expenseUnits(stores);
  const { from, to, unit, report } = finance;
  const controls = `<section class="card section"><div class="card-heading"><h2>Resultado de temporada</h2><button class="primary" data-action="new-expense">Registrar gasto</button></div>
    <form data-form="expense-filter" class="button-row"><label>Desde<input type="date" name="from" value="${esc(from)}" required></label>
    <label>Hasta<input type="date" name="to" value="${esc(to)}" required></label>
    <label>Puesto<select name="unit">${option('', 'Todo Pereyra CO', !unit)}${Object.entries(units).map(([id,n]) => option(id,n,unit===id)).join('')}</select></label>
    <button class="secondary">Consultar</button></form></section>`;
  if (!report) return controls + '<p>Cargando los movimientos del período…</p>';
  const amounts = Object.entries(units).filter(([id]) => !unit || id === unit).map(([id,name]) => {
    const sales = report.sales.find(s => s.unit === id)?.sales ?? 0;
    const refunds = report.refunds.find(r => r.unit === id)?.amount ?? 0;
    const expenses = report.expenses.filter(e => !e.voided && e.unit === id).reduce((sum,e) => sum + e.amount,0);
    return { name, sales, refunds, expenses, balance: sales - refunds - expenses };
  });
  const total = key => amounts.reduce((sum,row) => sum + row[key],0);
  const list = report.expenses.filter(e => !unit || e.unit === unit);
  return controls + `<div class="stats">${[['Ventas tras anulaciones','sales'],['Devoluciones de otros turnos','refunds'],['Gastos registrados','expenses'],['Resultado registrado','balance']].map(([name,key]) => `<div class="card stat"><span>${name}</span><strong>${brl(total(key))}</strong></div>`).join('')}</div>
    <section class="card section"><h2>Resultado por puesto</h2><p>Ventas sincronizadas menos devoluciones y gastos cargados. Los gastos compartidos se descuentan una vez en el total de Pereyra CO.</p>
    <div class="table-wrap"><table><thead><tr><th>Puesto</th><th>Ventas</th><th>Devoluciones</th><th>Gastos</th><th>Resultado</th></tr></thead><tbody>
    ${amounts.map(r => `<tr><td>${esc(r.name)}</td>${['sales','refunds','expenses','balance'].map(k => '<td>'+brl(r[k])+'</td>').join('')}</tr>`).join('')}</tbody></table></div></section>
    <section class="card section"><h2>Gastos del período</h2>${list.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha y puesto</th><th>Concepto</th><th>Importe</th><th>Registro</th></tr></thead><tbody>
    ${list.map(e => `<tr><td>${dayLabel(e.date)}<small>${esc(units[e.unit])}</small></td><td>${esc(e.description)}<small>${esc(e.category)}</small></td><td>${brl(e.amount)}</td>
    <td>${esc(e.name)}${e.voided ? `<small>Anulado por ${esc(e.voided.name)} · ${esc(e.voided.reason)}</small>` : `<button class="text-link" data-action="void-expense" data-id="${esc(e.id)}">Anular</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<p>Sin gastos registrados para este período.</p>'}</section>`;
}
