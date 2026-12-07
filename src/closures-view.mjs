import { brl, closingDetails, dayLabel, esc, eventsTable, hour, salesDetail } from './view.mjs';

function link(action, id, title, subtitle, aside = '') {
  return `<button class="closure-link" data-action="${action}" data-id="${esc(id)}"><span><strong>${esc(title)}</strong><small>${esc(subtitle)}</small></span><span>${esc(aside)} <b aria-hidden="true">›</b></span></button>`;
}
function stateOf(s) {
  if (s.status !== 'closed') return !s.flexible && s.cutoff <= Date.now() ? 'Arqueo pendiente' : 'Abierto';
  const c = s.closing;
  if (!c) return 'Cerrado · sin detalle de arqueo';
  const different = c.difference !== 0 || (c.terminal && Object.keys(c.terminal).some(m => c.terminal[m] !== c.terminalExpected[m]));
  if (!c.terminal) return (different ? 'Diferencia de efectivo' : 'Efectivo cuadra') + ' · Sin declaración de POSnet';
  return different ? 'Con diferencias' : 'Cuadra';
}
export function closuresPage(stores, panel) {
  const { store, days, more, date, shifts, selected } = panel ?? {};
  if (!store) return '<section class="card section"><h2>Locales</h2><div class="closure-grid">' +
    stores.map(s => link('closure-store', s.id, s.name, 'Ver jornadas')).join('') + '</div></section>';
  const name = stores.find(s => s.id === store)?.name ?? store;
  const back = (action, title) => `<button class="text-link" data-action="${action}">${esc(title)}</button>`;
  const path = `<nav aria-label="Ruta del panel de cierres" class="closure-path">${back('closure-home','Locales')} › ${date ? back('closure-days',name) : esc(name)}${date ? ' › ' + (selected ? back('closure-shifts', dayLabel(date)) : dayLabel(date)) : ''}${selected ? ' › Turno' : ''}</nav>`;
  if (!date) return path + `<section class="card section"><h2>Jornadas de ${esc(name)}</h2><div class="closure-list">${days.length ? days.map(d => link('closure-day',d.date,dayLabel(d.date),`${d.closed} de ${d.shifts} turnos cerrados`,brl(d.sales))).join('') : '<p>Todavía no hay jornadas registradas en este local.</p>'}</div>${more ? '<button class="secondary" data-action="closure-more-days">Ver días anteriores</button>' : ''}</section>`;
  if (!selected) return path + `<section class="card section"><h2>Turnos del ${dayLabel(date)}</h2><div class="closure-list">${shifts.map(s => link('closure-shift',s.id,s.operator,`${hour(s.openedAt)} – ${s.closedAt ? hour(s.closedAt) : 'en curso'} · ${s.terminalName} · ${stateOf(s)}`,brl(s.totals.gross-s.totals.voided))).join('')}</div></section>`;
  const { shift: s, rows, more: moreEvents } = selected;
  return path + `<section class="card section"><div class="card-heading"><div><h2>${esc(s.operator)}</h2><p>${esc(s.terminalName)} · ${hour(s.openedAt)} – ${s.closedAt ? hour(s.closedAt) : 'en curso'}</p></div><strong>${stateOf(s)}</strong></div>
    <h3>Arqueo del turno</h3>${s.closing ? closingDetails(s.closing) : '<p>El conteo se muestra después de confirmar el cierre.</p>'}
    ${s.intervention ? `<p>Cierre por relevo · ${esc(s.intervention.name)} · ${esc(s.intervention.reason)}</p>` : ''}
    ${s.receivedFrom ? `<p>Relevo: ${esc(s.receivedFrom.operator)} entregó ${brl(s.receivedFrom.countedCash)} · Recibido ${brl(s.openingCash)}</p>` : ''}
    </section><section class="card section"><h2>Ventas del turno · ${brl(s.totals.gross-s.totals.voided)}</h2>
    <p>${s.totals.sold-s.totals.refunds} pedidos válidos · ${s.storeId === 'choripan-playa' ? (s.sales.choripanes ?? 0)+' choripanes' : s.sales.churros+' churros vendidos · '+(s.totals.waste ?? 0)+' de merma'}</p>
    ${salesDetail(s.sales,s.storeId)}</section><section class="card section"><h2>Operaciones</h2>
    ${rows.length ? eventsTable(rows) : '<p>Sin operaciones registradas.</p>'}
    ${moreEvents ? '<button class="secondary" data-action="closure-more-events">Cargar más operaciones</button>' : ''}</section>`;
}
